import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, type BrowserContext, type CDPSession, type Locator, type Page } from 'playwright';
import {
  env,
  getChromiumLaunchArgs,
  hasDesktopDisplay,
  resolveChromiumChannels,
} from '../config/env.js';
import type {
  AgentProviderId,
  AgentTrainedAnswer,
  AuthUser,
  CandidateProfile,
  JobOpening,
  PlatformName,
} from '../types.js';
import {
  answerFormFieldsWithExternalAgent,
  getProviderMeta,
  planWithExternalAgent,
  serializeCandidateProfileForAgent,
  type AgentActionExecutionResult,
  type AgentActionHistoryEntry,
  type AgentTokenUsage,
  type LlmActionStep,
} from './agent-llm.service.js';
import { refuseAnswer, SECRET_FIELD_RE, type AnswerFacts } from '../agent/answer-guard.js';
import { classifyQuestion, cleanQuestionLabel, stripSelectOptionText } from '../agent/question-match.js';
import { createBrowserTools, type BrowserHost, type PageScan, type PlanStepInput } from '../agent/browser-tools.js';
import { runClaudeLoop, type ClaudeConversation, type ClaudeLoopEnd } from '../agent/claude-loop.js';
import { runClaudeCodeLoop } from '../agent/claude-code-loop.js';
import { mayUseClaudePlan } from '../agent/claude-plan-owner.js';
import { extractResumeTextAndLinks } from './resume-parser.service.js';
import { clearSiteBackoff } from './site-backoff.service.js';
import { buildOpening, CLAUDE_AGENT_SYSTEM } from '../agent/prompt.js';
import { answerFromPage, isProfilePage, isProfileSave, saysSave, splitSteps, understandTask, type BuiltInTask, type PageIdentity } from '../agent/built-in-brain.js';
import {
  applySiteProfile,
  planSiteProfile,
  pressSave,
  reachSiteProfile,
  setSiteValue,
  type ProfilePlan,
  type SiteProfileHost,
} from '../agent/site-profile.js';
import {
  buildAtsPromptPlaybook,
  detectClosedPostingText,
  isHoneypotControl,
  matchAtsPlaybook,
} from './ats-playbooks.js';
import {
  checkManualCaptchaCleared,
  detectPortalGate,
  isAccessDeniedGateReason,
} from './captcha-detector.js';
import type { DataStoreService, PortalStorageState } from './data-store.service.js';
import {
  extractLeadsAndPhoneLeadsFromPosts,
  splitTextAroundEmails,
  type ExtractedOutreachLead,
  type ExtractedPhoneLead,
} from './email-outreach.service.js';
import {
  executeSharedPortalSearch,
  type RawSearchJob,
  type SearchBlockReason,
  profileForSearch,
} from './job-search.service.js';
import type { ExistingApplicationRef } from './job-fit.service.js';
import { fitToSave, loadExistingApplications } from './found-jobs.js';
import { readJobPages } from './job-page-reader.js';
import { getPlatformAdapter } from './platform-registry.js';
import {
  captureSetOfMarksJpeg,
  detectPageArchetype,
  distillControlsToDomMap,
  formatDomMapForPrompt,
  type IndexedDomElement,
  type PageArchetype,
} from './som-dom-indexer.js';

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

const PROFILE_SAVE_STEP = 'save_profile';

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

export interface AgentDomControl {
  index: number;
  ref: string;
  tag: string;
  type: string;
  role: string;
  label: string;
  name: string;
  id: string;
  placeholder: string;
  autocomplete: string;
  dataTestId: string;
  required: boolean;
  checked?: boolean;
  offscreen?: boolean;
  groupLabel?: string;
  frameUrl?: string;
  options?: Array<{ value: string; text: string }>;
  selectedText?: string;
  min?: string;
  max?: string;
  customCombobox?: boolean;
  valuePreview: string;
  text: string;
  inSearchOrNavChrome?: boolean;
  box: AgentCursorBox;
}

interface PendingQuestionItem {
  ref: string;
  frameUrl?: string;
  questionLabel: string;
  tag: string;
  type: string;
  name: string;
  filledValue?: string;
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
  activeProvider: AgentProviderId;
  activeModel: string;
  status: AgentSessionStatus;
  currentUrl: string;
  pageTitle: string;
  canGoBack: boolean;
  canGoForward: boolean;
  sessionSaved: boolean;
  pauseReason: 'captcha' | 'login' | 'review' | null;
  pauseMessage: string | null;
  /** The pause is a question from the agent, which the user can answer in the chat. */
  awaitingAnswer?: boolean;
  /** The agent shows changes to a site profile and saves them only after a yes. */
  awaitingSave?: boolean;
  cursor: AgentCursorState;
  requirements: AgentRequirements;
  plan: AgentPlanStep[];
  messages: AgentChatMessage[];
  lastControlsCount: number;
  extractedCount: number;
  batchQueue: AgentBatchQueueState | null;
  filledReview?: AgentFilledReviewItem[];
  latestFrame: string | null;
}

export type AgentStreamEvent =
  | { type: 'snapshot'; snapshot: AgentSessionSnapshot }
  | { type: 'state'; snapshot: Omit<AgentSessionSnapshot, 'latestFrame'> }
  | { type: 'frame'; data: string; width: number; height: number; url: string; title: string }
  | { type: 'cursor'; cursor: AgentCursorState }
  | { type: 'pong'; ts: number }
  | { type: 'error'; error: string };

export type AgentIntent =
  | { kind: 'continue' }
  | { kind: 'save_session' }
  | { kind: 'open_login' }
  | { kind: 'navigate'; url: string }
  | { kind: 'go_back' }
  | { kind: 'reload' }
  | { kind: 'scroll'; deltaY: number }
  | { kind: 'click_target'; markId?: number; query?: string }
  | { kind: 'find_and_apply'; maxJobs?: number }
  | { kind: 'fill_form' }
  | { kind: 'search_jobs'; role?: string; location?: string }
  | { kind: 'apply_jobs'; maxJobs?: number }
  | { kind: 'inspect' }
  | { kind: 'set_requirements' }
  | { kind: 'help_or_chat' };

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface ParallelWorkerRecord {
  job: JobOpening;
  workerSession: ManagedSession;
  outcome: 'gated' | 'review' | 'needs_confirmation' | 'applied' | 'skipped' | 'aborted' | 'done' | 'failed' | null;
  status: AgentBatchWorkerStatus['status'];
  detail: string;
  settled: boolean;
  messagesMerged: boolean;
  promise?: Promise<void>;
}

export interface AgentTraceEntry {
  turn: number;
  timestamp: string;
  url: string;
  archetype: PageArchetype;
  provider: AgentProviderId;
  model: string;
  usedVision: boolean;
  repairedJson: boolean;
  latencyMs: number;
  usage?: AgentTokenUsage;
  evaluation?: string;
  thought?: string;
  nextGoal?: string;
  reply: string;
  done: boolean;
  actions: LlmActionStep[];
  rejectedActions?: Array<{ type: string; reason: string }>;
  actionResults: AgentActionExecutionResult[];
  validationErrors: string[];
  outcome: string;
}

interface WaitingPointerInput {
  kind: 'move' | 'wheel';
  x?: number;
  y?: number;
  deltaX: number;
  deltaY: number;
}

/** The Claude agent of one browser tab. Its conversation is kept, so follow-up messages build on what it knows. */
interface ClaudeSessionState {
  conversation: ClaudeConversation;
  /** Set while the agent works. Stop aborts it. */
  controller: AbortController | null;
  running: Promise<ClaudeTaskResult> | null;
  /** Messages the user wrote while the agent works. */
  inbox: string[];
  /** What the agent waits for: an answer, a sign-in or robot check, or the user's own look at the form. */
  waiting: 'question' | 'gate' | 'review' | null;
  /** Everything the user wrote, and their answer to the last question of the agent. */
  said: string[];
  replies: string[];
  /** The agent pressed the button that sends the application. */
  pressedSend: boolean;
  /** Work the agent started on other job sites from this chat. */
  sites: Map<PlatformName, string>;
  /** This run was started from the chat of another site, so it starts no more of them. */
  delegated: boolean;
}

/** Browsers that may work for one chat at the same time, next to its own. A server has less memory. */
const MAX_OTHER_SITES = hasDesktopDisplay() ? 2 : 1;

const SAVE_YES_RE = /^(?:yes|yeah|yep|ok(?:ay)?|sure|go\s*ahead|do\s+it|save|haan?)\b/i;
const SAVE_NO_RE = /^(?:no|nope|cancel|stop|don'?t|leave|not\s+now|nahi)\b/i;

interface ClaudeTaskResult {
  kind: 'finished' | 'answered' | 'paused' | 'stopped' | 'failed';
  outcome: string | null;
}

type AgentProviderConfig = { provider: AgentProviderId; model: string; baseUrl: string; apiKey: string };

/** From this size on, a new message starts a new conversation, which is faster and cheaper. */
const CLAUDE_CONVERSATION_LIMIT = 150_000;

interface ManagedSession {
  key: string;
  user: AuthUser;
  platform: PlatformName;
  activeProvider: AgentProviderId;
  activeModel: string;
  context: BrowserContext | null;
  page: Page | null;
  cdp: CDPSession | null;
  emitter: EventEmitter;
  subscriberCount: number;
  status: AgentSessionStatus;
  currentUrl: string;
  pageTitle: string;
  historyBackStack: string[];
  historyForwardStack: string[];
  sessionSaved: boolean;
  sawAuthPage: boolean;
  pauseReason: 'captcha' | 'login' | 'review' | null;
  pauseMessage: string | null;
  cursor: AgentCursorState;
  requirements: AgentRequirements;
  plan: AgentPlanStep[];
  messages: AgentChatMessage[];
  lastControlsCount: number;
  extractedCount: number;
  batchQueue: AgentBatchQueueState | null;
  queueRunEpoch: number;
  queueNavigatedJobId: string | null;
  latestFrame: string | null;
  lastFrameAt: number;
  lastFrameEmitAt?: number;
  frameTimer?: NodeJS.Timeout | null;
  fallbackTimer: NodeJS.Timeout | null;
  fallbackInFlight: boolean;
  inputQueue: Promise<void>;
  /** Newest queued mouse move or scroll that has not started yet; later ones are merged into it. */
  waitingPointerInput?: WaitingPointerInput | null;
  /** Where the pointer was during the last scroll. Cleared by any other input. */
  lastWheelPoint?: string | null;
  abortWork: boolean;
  idleTimer: NodeJS.Timeout | null;
  pendingQuestions?: PendingQuestionItem[];
  isBackgroundWorker?: boolean;
  parentSession?: ManagedSession;
  workerJobId?: string;
  pendingBackgroundPages?: number;
  workerOwnedPages?: Set<Page>;
  parallelWorkers?: Map<string, ParallelWorkerRecord>;
  trace?: AgentTraceEntry[];
  claude?: ClaudeSessionState;
  /** Changes on the site that wait for the user's yes. The yes counts once, and only for exactly these values. */
  saveAsk?: { values: string; approved: boolean };
  /** What fields showed when the agent first saw them, to show the user what would change. */
  firstValues?: Map<string, string>;
  /** A task of the built-in agent that waits for the user, and the steps that come after it. */
  builtIn?: {
    waiting: 'yes' | 'gate';
    /** What to do again after the sign-in or human check. */
    task?: Extract<BuiltInTask, { kind: 'profile_fill' | 'set_value' }>;
    said: string;
    plan?: ProfilePlan;
    updateAll?: boolean;
    next: string[];
  };
  /** The plan of the agent replaced an open sign-in step. */
  loginNotSaved?: boolean;
  /** Recorded Q&A pairs and their sources for the current form before Ready/Review. */
  filledReview?: AgentFilledReviewItem[];
  /** True when the last form fill used any non-exact / AI answer or left a required question unanswered. */
  lastRunHadInexactAnswer?: boolean;
}

function parseChatTrainingRule(message: string): { questionPattern: string; answer: string } | null {
  const arrowMatch = message.match(/^(?:train|teach|learn|remember)\s*:?\s*(.+?)\s*(?:->|=>|=|:)\s*(.+)$/i);
  if (arrowMatch?.[1] && arrowMatch[2]) {
    return { questionPattern: arrowMatch[1].trim(), answer: arrowMatch[2].trim() };
  }
  const whenMatch = message.match(/^when\s+(?:asked|prompted\s+for|you\s+see)\s+["']?(.+?)["']?\s+(?:answer|fill|enter|reply|use)\s+["']?(.+?)["']?$/i);
  if (whenMatch?.[1] && whenMatch[2]) {
    return { questionPattern: whenMatch[1].trim(), answer: whenMatch[2].trim() };
  }
  return null;
}

function parseCtcNumericVariants(rawCtc: string): { annual: number; monthly: number; lakhs: number } | null {
  const cleaned = rawCtc.replace(/,/g, '').trim().toLowerCase();
  const numMatch = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;
  const val = Number(numMatch[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  if (/(lpa|lac|lakh)/i.test(cleaned) || val < 100) {
    const annual = Math.round(val * 100_000);
    return { annual, monthly: Math.round(annual / 12), lakhs: val };
  }
  if (/(month|pm|\/mo)/i.test(cleaned) || val < 120_000) {
    const monthly = Math.round(val);
    const annual = monthly * 12;
    return { annual, monthly, lakhs: Number((annual / 100_000).toFixed(2)) };
  }
  const annual = Math.round(val);
  return { annual, monthly: Math.round(annual / 12), lakhs: Number((annual / 100_000).toFixed(2)) };
}

export function findMatchingTrainedRule(
  questionKey: string,
  rules: AgentTrainedAnswer[],
  platform?: PlatformName,
): AgentTrainedAnswer | null {
  const normKey = questionKey.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!normKey || rules.length === 0) return null;

  const scopedRules = rules.filter((r) => {
    const scope = r.platformScope ?? 'global';
    return scope === 'global' || (platform !== undefined && scope === platform);
  });
  if (scopedRules.length === 0) return null;

  const rankSort = (a: AgentTrainedAnswer, b: AgentTrainedAnswer) => {
    const aExactScope = platform && a.platformScope === platform ? 1 : 0;
    const bExactScope = platform && b.platformScope === platform ? 1 : 0;
    if (bExactScope !== aExactScope) return bExactScope - aExactScope;
    const confDiff = (b.confidence ?? 0.7) - (a.confidence ?? 0.7);
    if (Math.abs(confDiff) > 0.05) return confDiff;
    return b.questionPattern.length - a.questionPattern.length;
  };

  const exactMatches = scopedRules
    .filter((r) => r.matchMode === 'exact' && normKey === r.questionPattern.trim().toLowerCase())
    .sort(rankSort);
  if (exactMatches.length > 0) return exactMatches[0]!;

  const sorted = [...scopedRules].sort(rankSort);
  for (const rule of sorted) {
    const tokens = rule.questionPattern
      .toLowerCase()
      .split(/[;|,]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    if (rule.matchMode === 'exact') {
      if (containsWholeWords(normKey, rule.questionPattern.trim().toLowerCase())) return rule;
      continue;
    }
    if (tokens.some((tok) => containsWholeWords(normKey, tok))) {
      return rule;
    }
  }
  return null;
}

/** "sex" is in "sex / gender" but not in "Essex"; "male" is in "Male" but not in "Female". */
function containsWholeWords(text: string, words: string): boolean {
  if (!words) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(words)}(?=[^\\p{L}\\p{N}]|$)`, 'iu').test(text);
}

/** Finds the option that means `desired`. Never guesses: "Male" does not pick "Female", "No" does not pick "Not sure". */
export function pickChoiceOption<T extends Pick<AgentDomControl, 'text' | 'label'>>(options: T[], desired: string): T | null {
  const wanted = desired.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!wanted) return null;
  const texts = (o: T) => [o.text, o.label].map((t) => (t || '').replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean);
  const exact = options.find((o) => texts(o).includes(wanted));
  if (exact) return exact;
  const startsWith = options.filter((o) => texts(o).some((t) => t.startsWith(wanted) && containsWholeWords(t, wanted)));
  if (startsWith.length === 1) return startsWith[0]!;
  const contains = options.filter((o) => texts(o).some((t) => containsWholeWords(t, wanted)));
  return contains.length === 1 ? contains[0]! : null;
}

const PLACEHOLDER_OPTION_RE = /^(?:select(?:\s+an?)?(?:\s+option)?|choose(?:\s+one|\s+an?)?|please\s+select|none\s+selected|pick\s+one|-+|--.*)$/i;
const FINAL_SUBMIT_TEXT_RE = /\b(?:submit(?:\s+(?:my\s+)?application)?|send\s+(?:my\s+)?application|finish(?:\s+(?:my\s+)?application)?|complete\s+(?:my\s+)?application|confirm\s+(?:my\s+)?application|apply\s+now)\b/i;
const NON_SUBMIT_BUTTON_TEXT_RE = /\b(?:search|find\s+jobs?|filter|continue|next|back|previous|cancel|close|save\s+draft|skip|reset|clear)\b/i;
/** Ashby's "Upload file" is technically a submit button. Only the whole button text counts, so "Upload and submit" still does. */
const FILE_BUTTON_TEXT_RE = /^(?:upload|attach|choose|browse|replace|remove)(?:\s+(?:a|an|your|new|another))?(?:\s+(?:files?|resume|résumé|cv|documents?|cover\s+letter|photo))?$/i;
const CONFIRMATION_TEXT_RE = /\b(?:application\s+(?:has\s+been\s+)?submitted|thank\s+you\s+for\s+applying|thanks\s+for\s+applying|we\s+(?:have\s+)?received\s+your\s+application|application\s+received|already\s+applied|successfully\s+applied|your\s+application\s+was\s+sent)\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseSingleNumber(raw: string): number | null {
  const m = raw.trim().match(/^-?\d+(?:\.\d+)?(?:\s*(?:years?|yrs?|months?|mos?|days?|lpa|lakhs?|%))?$/i);
  if (!m) return null;
  const numMatch = raw.match(/-?\d+(?:\.\d+)?/);
  if (!numMatch) return null;
  const n = Number(numMatch[0]);
  return Number.isFinite(n) ? n : null;
}

/** Returns true only when visible page text contains explicit proof that an application was submitted. */
export function hasApplicationConfirmationText(text: string): boolean {
  return CONFIRMATION_TEXT_RE.test((text || '').replace(/\s+/g, ' '));
}

/** Shared final-submit detector covering submit wording, finish, send application, apply now, and type=submit. */
export function isFinalSubmitControl(
  control: Pick<AgentDomControl, 'tag' | 'type' | 'text' | 'label' | 'role' | 'inSearchOrNavChrome'>,
): boolean {
  if (control.inSearchOrNavChrome) return false;
  const clickable =
    control.tag === 'button' ||
    control.tag === 'a' ||
    control.type === 'submit' ||
    control.type === 'button' ||
    control.role === 'button';
  if (!clickable) return false;

  const combined = `${control.text || ''} ${control.label || ''}`.replace(/\s+/g, ' ').trim();
  if (FINAL_SUBMIT_TEXT_RE.test(combined)) return true;
  if (FILE_BUTTON_TEXT_RE.test((control.text || control.label || '').replace(/\s+/g, ' ').trim())) return false;
  if (control.type === 'submit' && !NON_SUBMIT_BUTTON_TEXT_RE.test(combined)) return true;
  return false;
}

/** Returns true when pressing a key inside an application form could trigger form submission. */
export function isFinalSubmitKeyPress(key: string, inApplicationForm: boolean): boolean {
  if (!inApplicationForm) return false;
  const normalized = (key || '').trim().toLowerCase();
  return normalized === 'enter' || normalized === 'return';
}

export function deriveLocationParts(
  rawLocation: string,
  _rawPhone = '',
  profile?: Partial<CandidateProfile>,
): {
  city: string;
  state: string;
  country: string;
  postalCode: string;
  streetAddress: string;
} {
  const cleaned = (rawLocation || '').replace(/\s+/g, ' ').trim();
  const segments = cleaned.split(',').map((s) => s.trim()).filter(Boolean);

  const city = segments[0] || '';
  const state = profile?.state?.trim() || (segments.length >= 2 ? segments[segments.length - 1]! : '');
  const country = profile?.country?.trim() || '';
  const postalCode = profile?.postalCode?.trim() || '';
  const streetAddress =
    profile?.streetAddress?.trim() ||
    (segments.length >= 2 ? segments.slice(0, 2).join(', ') : '');

  return { city, state, country, postalCode, streetAddress };
}

function calculateAgeFromDob(dobRaw: string): number | null {
  const clean = dobRaw.trim();
  if (!clean) return null;
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dmy = clean.match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})$/);
  const year = iso ? Number(iso[1]) : dmy ? Number(dmy[3]) : Number.NaN;
  const month = iso ? Number(iso[2]) : dmy ? Number(dmy[2]) : Number.NaN;
  const day = iso ? Number(iso[3]) : dmy ? Number(dmy[1]) : Number.NaN;
  if (!Number.isFinite(year) || year < 1940 || year > 2015) return null;
  const now = new Date();
  let age = now.getFullYear() - year;
  if (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day)) {
    age -= 1;
  }
  return age >= 14 && age <= 90 ? age : null;
}

function formatDobForControl(dobRaw: string, control: AgentDomControl): string {
  const clean = dobRaw.trim();
  if (!clean) return '';
  if (control.type === 'date') {
    const dmy = clean.match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})$/);
    if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    return clean;
  }
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso && /dd[/.-]mm[/.-]yyyy/i.test(`${control.placeholder} ${control.label}`)) {
    return `${iso[3]}/${iso[2]}/${iso[1]}`;
  }
  return clean;
}

function clampNumericToControl(num: number, control: AgentDomControl): string {
  let result = num;
  const minVal = control.min ? Number(control.min) : Number.NaN;
  const maxVal = control.max ? Number(control.max) : Number.NaN;
  if (Number.isFinite(minVal) && result < minVal) result = minVal;
  if (Number.isFinite(maxVal) && result > maxVal) result = maxVal;
  return String(Math.round(result));
}

export function matchBestSelectOption(
  control: AgentDomControl,
  targetValue?: string,
  _questionKey = '',
): { value: string; label: string } | null {
  const cleanTarget = (targetValue ?? '').trim();
  if (!cleanTarget) return null;

  const allOpts = control.options ?? [];
  const validOpts = allOpts.filter(
    (o) =>
      o.text.trim().length > 0 &&
      !PLACEHOLDER_OPTION_RE.test(o.text.trim()) &&
      o.value.trim().length > 0,
  );
  const pool =
    validOpts.length > 0
      ? validOpts
      : allOpts.filter((o) => o.text.trim().length > 0 && !PLACEHOLDER_OPTION_RE.test(o.text.trim()));
  if (pool.length === 0) return null;

  const t = cleanTarget.toLowerCase();
  const exact = pool.find(
    (o) => o.text.trim().toLowerCase() === t || o.value.trim().toLowerCase() === t,
  );
  if (exact) return { value: exact.value || exact.text, label: exact.text };

  const wordBoundaryRe = new RegExp(`(^|[^a-z0-9])${escapeRegExp(t)}([^a-z0-9]|$)`, 'i');
  const wholeWord = pool.find(
    (o) => wordBoundaryRe.test(o.text.trim()) || wordBoundaryRe.test(o.value.trim()),
  );
  if (wholeWord) return { value: wholeWord.value || wholeWord.text, label: wholeWord.text };

  const targetNum = parseSingleNumber(t);
  if (targetNum !== null) {
    // 1. Numeric range match (e.g., "1-3 years", "1 to 3", "3–5")
    const rangeHit = pool.find((o) => {
      const m = o.text.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|\bto\b)\s*(\d+(?:\.\d+)?)/i);
      if (!m) return false;
      const low = Number(m[1]);
      const high = Number(m[2]);
      return Number.isFinite(low) && Number.isFinite(high) && targetNum >= low && targetNum <= high;
    });
    if (rangeHit) return { value: rangeHit.value || rangeHit.text, label: rangeHit.text };

    // 2. Less than / under match (e.g., "Less than 1 year")
    const underHit = pool.find((o) => {
      const m = o.text.match(/(?:less\s+than|under|below|<)\s*(\d+(?:\.\d+)?)/i);
      if (!m) return false;
      const bound = Number(m[1]);
      return Number.isFinite(bound) && targetNum < bound;
    });
    if (underHit) return { value: underHit.value || underHit.text, label: underHit.text };

    // 3. Open-ended upper match (e.g., "5+ years", ">= 5", "5 or more")
    const plusHit = pool.find((o) => {
      const m = o.text.match(/(\d+(?:\.\d+)?)\s*(?:\+|or\s+more)|(?:>=|at\s+least|more\s+than|over)\s*(\d+(?:\.\d+)?)/i);
      if (!m) return false;
      const bound = Number(m[1] ?? m[2]);
      if (!Number.isFinite(bound)) return false;
      return /more\s+than|over/i.test(m[0]) ? targetNum > bound : targetNum >= bound;
    });
    if (plusHit) return { value: plusHit.value || plusHit.text, label: plusHit.text };

    // 4. Exact numeric token match so "1" never matches "10 years"
    const exactNumRe = new RegExp(`(?<!\\d)${escapeRegExp(String(targetNum))}(?!\\d)`);
    const numHit = pool.find((o) => exactNumRe.test(o.text));
    if (numHit) return { value: numHit.value || numHit.text, label: numHit.text };
  }

  return null;
}

export function resolveLegacyFieldValue(
  control: AgentDomControl,
  profile: CandidateProfile,
  req: AgentRequirements,
  trainedRules: AgentTrainedAnswer[] = [],
  platform?: PlatformName,
): { value: string; fieldLabel: string; ruleId?: string; source?: 'profile' | 'trained'; exact?: boolean } | null {
  if (control.inSearchOrNavChrome || isHoneypotControl(control)) return null;
  const rawLabel = (control.groupLabel || control.label || '').trim();
  const key = `${control.groupLabel || ''} ${control.label} ${control.placeholder} ${control.name} ${control.id} ${control.dataTestId}`.toLowerCase();
  const ac = (control.autocomplete || '').toLowerCase().trim();
  if (!key.trim() && !ac) return null;

  if (
    (/(search|keyword|query|filter)/i.test(key) && !/(job title|role)/i.test(key)) ||
    /(edit\s+location|text-input-where|text-input-what|city,\s*state,\s*zip|job\s*title,\s*keywords)/i.test(key)
  ) {
    return null;
  }
  if (SECRET_FIELD_RE.test(key)) {
    return null;
  }

  // 1. User-trained Q&A rules take top priority (match against readable label when present to avoid technical-id accidents)
  const trainedKey = cleanQuestionLabel(rawLabel || control.placeholder || `${control.name} ${control.id}`);
  const matchedRule = findMatchingTrainedRule(trainedKey, trainedRules, platform);
  if (matchedRule) {
    return {
      value: matchedRule.answer,
      fieldLabel: matchedRule.questionPattern,
      ruleId: matchedRule.id,
      source: 'trained',
      exact: matchedRule.matchMode === 'exact' || trainedKey.toLowerCase() === matchedRule.questionPattern.trim().toLowerCase(),
    };
  }

  const classified = classifyQuestion(control);
  if (classified.kind !== 'field') {
    return null;
  }

  // Step 1.6: location/address ALWAYS comes from the user's saved profile, never the job search city (req.location).
  const geo = deriveLocationParts(profile.location, profile.phone, profile);

  const finalizeSelectMatch = (val: string, fieldLabel: string) => {
    const clean = val.trim();
    if (!clean) return null;
    if (control.tag === 'select' && (control.options?.length ?? 0) > 0) {
      const picked = matchBestSelectOption(control, clean, trainedKey);
      return picked
        ? { value: picked.label || picked.value, fieldLabel, source: 'profile' as const, exact: classified.exact }
        : null;
    }
    return { value: clean, fieldLabel, source: 'profile' as const, exact: classified.exact };
  };

  const ret = (value: string, fieldLabel: string) =>
    value ? { value, fieldLabel, source: 'profile' as const, exact: classified.exact } : null;

  switch (classified.field) {
    case 'dob':
      return profile.dateOfBirth ? ret(formatDobForControl(profile.dateOfBirth, control), 'Date of Birth') : null;
    case 'age': {
      const age = calculateAgeFromDob(profile.dateOfBirth);
      return age !== null ? ret(clampNumericToControl(age, control), 'Age') : null;
    }
    case 'gender':
      return profile.gender ? finalizeSelectMatch(profile.gender, 'Gender') : null;
    case 'nationality':
      return profile.nationality ? finalizeSelectMatch(profile.nationality, 'Nationality') : null;
    case 'languages':
      return profile.languagesKnown ? ret(profile.languagesKnown, 'Languages') : null;
    case 'disability':
      return profile.disabilityStatus ? finalizeSelectMatch(profile.disabilityStatus, 'Disability Status') : null;
    case 'veteran':
      return profile.veteranStatus ? finalizeSelectMatch(profile.veteranStatus, 'Veteran Status') : null;
    case 'postal_code':
      return geo.postalCode ? ret(geo.postalCode, 'Postal Code') : null;
    case 'street_address':
      return geo.streetAddress ? ret(geo.streetAddress, 'Street Address') : null;
    case 'state':
      return geo.state ? finalizeSelectMatch(geo.state, 'State') : null;
    case 'country':
      return geo.country ? finalizeSelectMatch(geo.country, 'Country') : null;
    case 'email':
      return profile.email ? ret(profile.email, 'Email') : null;
    case 'phone':
      return profile.phone ? ret(profile.phone, 'Phone Number') : null;
    case 'first_name':
      return profile.fullName ? ret(profile.fullName.split(/\s+/)[0] || profile.fullName, 'First Name') : null;
    case 'last_name': {
      if (!profile.fullName) return null;
      const parts = profile.fullName.trim().split(/\s+/);
      return parts.length > 1 ? ret(parts.slice(1).join(' '), 'Last Name') : null;
    }
    case 'full_name':
      return profile.fullName ? ret(profile.fullName, 'Full Name') : null;
    case 'linkedin_url':
      return profile.linkedinUrl ? ret(profile.linkedinUrl, 'LinkedIn URL') : null;
    case 'github_url':
      return profile.githubUrl ? ret(profile.githubUrl, 'GitHub / Code URL') : null;
    case 'portfolio_url':
      return profile.portfolioUrl ? ret(profile.portfolioUrl, 'Portfolio URL') : null;
    case 'current_ctc': {
      if (!profile.currentCtc) return null;
      const ctc = parseCtcNumericVariants(profile.currentCtc);
      const val =
        ctc && /month|per\s*month|\/mo/i.test(key)
          ? String(ctc.monthly)
          : ctc && (control.type === 'number' || /annual|per\s*annum|yearly|rupee|inr/i.test(key))
            ? String(/lpa|lac|lakh/i.test(key) ? ctc.lakhs : ctc.annual)
            : control.type === 'number'
              ? profile.currentCtc.replace(/[^\d.]/g, '')
              : profile.currentCtc;
      return val ? ret(val, 'Current CTC') : null;
    }
    case 'expected_ctc': {
      const rawSource = (req.minSalary || profile.expectedCtc || '').trim();
      if (!rawSource) return null;
      const ctc = parseCtcNumericVariants(rawSource);
      const val =
        ctc && /month|per\s*month|\/mo/i.test(key)
          ? String(ctc.monthly)
          : ctc && (control.type === 'number' || /annual|per\s*annum|yearly|rupee|inr/i.test(key))
            ? String(/lpa|lac|lakh/i.test(key) ? ctc.lakhs : ctc.annual)
            : control.type === 'number'
              ? rawSource.replace(/[^\d.]/g, '')
              : rawSource;
      return val ? ret(val, 'Expected CTC') : null;
    }
    case 'notice_period': {
      const rawSource = (req.noticePeriod || profile.noticePeriod || '').trim();
      if (!rawSource) return null;
      const daysMatch = rawSource.match(/(\d+)/);
      const val =
        control.type === 'number' || /\bin\s*days\b/i.test(key)
          ? (daysMatch?.[1] || rawSource.replace(/[^\d]/g, ''))
          : /\bin\s*months\b/i.test(key) && daysMatch
            ? String(Math.max(1, Math.round(Number(daysMatch[1]) / 30)))
            : rawSource;
      return val ? ret(val, 'Notice Period') : null;
    }
    case 'years_experience':
      return profile.yearsExperience > 0 ? ret(clampNumericToControl(profile.yearsExperience, control), 'Years of Experience') : null;
    case 'current_location': {
      const val = (profile.location || geo.city || '').trim();
      return val ? ret(val, 'Location') : null;
    }
    case 'relocate':
      return finalizeSelectMatch(profile.willingToRelocate ? 'Yes' : 'No', 'Commute / Relocation');
    case 'work_authorization': {
      if (!profile.workAuthorization) return null;
      // "…to work in the country you applied for" or in a country the profile does not name: ask, do not assume.
      const place = trainedKey.toLowerCase().match(/\bto work in (?:the )?(.+?)\s*\??$/)?.[1];
      if (place && !containsWholeWords(`${profile.workAuthorization} ${geo.country}`.toLowerCase(), place)) return null;
      return finalizeSelectMatch(profile.workAuthorization, 'Work Authorization');
    }
    case 'visa_sponsorship':
      return null;
    case 'work_mode': {
      const mode = (profile.workModePreference || req.workMode || '').trim();
      return mode ? finalizeSelectMatch(mode, 'Work Mode') : null;
    }
    case 'current_company':
      return profile.currentCompany ? ret(profile.currentCompany, 'Current Employer') : null;
    case 'field_of_study':
      return profile.fieldOfStudy ? finalizeSelectMatch(profile.fieldOfStudy, 'Field of Study') : null;
    case 'highest_degree':
      return profile.highestDegree ? finalizeSelectMatch(profile.highestDegree, 'Education') : null;
    case 'university':
      return profile.university ? ret(profile.university, 'University / College') : null;
    case 'graduation_year':
      return profile.graduationYear ? ret(profile.graduationYear, 'Graduation Year') : null;
    case 'cgpa': {
      if (!profile.cgpaOrPercentage) return null;
      const val =
        control.type === 'number'
          ? profile.cgpaOrPercentage.replace(/[^\d.]/g, '')
          : profile.cgpaOrPercentage;
      return val ? ret(val, 'CGPA / Percentage') : null;
    }
    case 'role_title': {
      const val = (profile.headline || profile.preferredRoles[0] || '').trim();
      return val ? ret(val, 'Role / Title') : null;
    }
    case 'skills':
      return profile.skills.length > 0 ? ret(profile.skills.slice(0, 20).join(', '), 'Skills') : null;
    case 'start_date':
    case 'referral_source':
      return null;
    case 'achievements':
      return profile.achievements.length > 0 ? ret(profile.achievements.join(' • '), 'Achievements') : null;
    case 'summary':
    case 'cover_letter': {
      const summaryText = (profile.summary || req.customNotes || '').trim();
      return summaryText ? ret(summaryText, 'Summary / Cover Note') : null;
    }
  }
}

export function resolveLegacyRadioDefault(
  opts: AgentDomControl[],
  questionKey: string,
  profile: CandidateProfile,
  _req: AgentRequirements,
  trainedRules: AgentTrainedAnswer[],
  platform?: PlatformName,
): { desiredAnswer: string; displayLabel: string; ruleId?: string } | null {
  const sample = opts[0];
  if (!sample) return null;
  const trained = findMatchingTrainedRule(questionKey, trainedRules, platform);
  if (trained) {
    return {
      desiredAnswer: trained.answer,
      displayLabel: trained.questionPattern,
      ruleId: trained.id,
    };
  }

  const qLower = questionKey.toLowerCase();
  const displayLabel = (sample.groupLabel || sample.name || 'Option').replace(/\*/g, '').replace(/\s+/g, ' ').trim();

  if (/\b(?:resume|cv)\b/i.test(qLower) && profile.resumeFilename) {
    return { desiredAnswer: profile.resumeFilename, displayLabel: 'Resume Selection' };
  }
  if (
    (/\b(?:willing|open|able|comfortable|ready|can you|could you|would you)\b.{0,60}(?:commut|relocat)/i.test(qLower) ||
      (/(commut|relocat)/i.test(qLower) && displayLabel.split(/\s+/).length <= 4)) &&
    !/\b(?:why|reason|explain|describe|details?|sponsor|visa|assist\w*|support|package|reimburs\w*|expenses?|costs?|help)\b/i.test(qLower)
  ) {
    return { desiredAnswer: profile.willingToRelocate ? 'Yes' : 'No', displayLabel: 'Commute / Relocation' };
  }
  if (/(work\s*mode|work\s*arrangement|remote|hybrid|onsite|on-site)/i.test(qLower) && profile.workModePreference) {
    return { desiredAnswer: profile.workModePreference, displayLabel: 'Work Mode' };
  }
  if (/(^|\b)(gender|sex)(\b|$)/i.test(qLower) && profile.gender) {
    return { desiredAnswer: profile.gender, displayLabel: 'Gender' };
  }
  if (/(disability|disabled)/i.test(qLower) && profile.disabilityStatus) {
    return { desiredAnswer: profile.disabilityStatus, displayLabel: 'Disability Status' };
  }
  if (/(veteran)/i.test(qLower) && profile.veteranStatus) {
    return { desiredAnswer: profile.veteranStatus, displayLabel: 'Veteran Status' };
  }
  return null;
}

export function resolveLegacyCheckboxAction(
  control: AgentDomControl,
  trainedRules: AgentTrainedAnswer[],
  platform?: PlatformName,
): { desiredChecked: boolean; fieldLabel: string; ruleId?: string } | null {
  if (control.inSearchOrNavChrome) return null;
  const key = `${control.groupLabel || ''} ${control.label} ${control.text} ${control.name} ${control.id}`.toLowerCase();
  if (!key.trim() || /(subscribe|newsletter|marketing|promotional|job\s*alert|weekly\s*digest)/i.test(key)) {
    return null;
  }

  const trained = findMatchingTrainedRule(key, trainedRules, platform);
  if (trained) {
    const yes = !/^(no|false|uncheck|0)$/i.test(trained.answer.trim());
    return { desiredChecked: yes, fieldLabel: trained.questionPattern, ruleId: trained.id };
  }

  return null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function getFileMtimeMs(filePath: string): Promise<number | null> {
  try {
    const stat = await fs.stat(filePath);
    return stat.mtimeMs;
  } catch {
    return null;
  }
}

async function resolveProfileCookiesFile(profileDir: string): Promise<string | null> {
  const candidates = [
    path.join(profileDir, 'Default', 'Network', 'Cookies'),
    path.join(profileDir, 'Default', 'Cookies'),
  ];
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
  return null;
}

async function isSignedInPortalDom(page: Page): Promise<boolean> {
  return page
    .evaluate(() =>
      Boolean(
        document.querySelector(
          '#AccountMenu, [data-gnav-element-name="AccountMenu"], [aria-label="Account"], a[href*="myjobs"], a[href*="logout" i], [class*="nI-gNb-drawer"], [data-testid="nav-settings"], #ia-container',
        ),
      ),
    )
    .catch(() => false);
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.azure.internal',
  '0.0.0.0',
]);

export function normalizeTargetUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;

  let candidate: string | null = null;
  if (/^https?:\/\//i.test(trimmed)) {
    candidate = trimmed;
  } else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) {
    candidate = `https://${trimmed}`;
  } else {
    return null;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;

    const host = parsed.hostname.toLowerCase();
    if (!host || BLOCKED_METADATA_HOSTS.has(host) || host.startsWith('169.254.')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const KNOWN_LOCATION_RE =
  /\b(?:in|at)\s+(remote|hybrid|on-?site|india|bengaluru|bangalore|mumbai|delhi(?:\s+ncr)?|ncr|hyderabad|pune|chennai|noida|gurgaon|gurugram|kolkata|ahmedabad|jaipur|kochi|indore|chandigarh|san\s+francisco|new\s+york|nyc|austin|seattle|london|berlin|singapore|toronto|dubai)\b/i;

export function extractRequestedJobTarget(message: string): {
  title?: string;
  company?: string;
  excludedCompany?: string;
} {
  const cleanMsg = (message || '').replace(/\s+/g, ' ').trim();
  if (!cleanMsg) return {};

  const excludedMatch = cleanMsg.match(/\(\s*not\s+(?:at\s+)?([^)]+?)\s*\)/i);
  const excludedCompany = excludedMatch?.[1]?.trim() || undefined;
  const withoutParens = cleanMsg.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();

  const openMatch = withoutParens.match(
    /^(?:open|apply(?:\s+to)?|select|view|pick)\s+(?:the\s+)?(.+?)(?:\s+and\s+(?:fill|pause|apply|submit|review)|$)/i,
  );
  let title: string | undefined;
  let company: string | undefined;
  if (openMatch?.[1]) {
    let phrase = openMatch[1]
      .replace(/\b(?:listing|opening|position|role|job|posting)\b$/i, '')
      .replace(/[.,;]+$/, '')
      .trim();
    const atMatch = phrase.match(/^(.+?)\s+at\s+([A-Za-z0-9][A-Za-z0-9 &.'-]{1,40})$/i);
    if (atMatch?.[1] && atMatch?.[2]) {
      phrase = atMatch[1].trim();
      company = atMatch[2].trim();
    }
    if (
      /^[a-z0-9]/i.test(phrase) &&
      phrase.length >= 2 &&
      !/^(?:this|the|form|page|login|screen|portal|jobs?|applications?|next(?:\s+step)?|it|here|apply)$/i.test(phrase)
    ) {
      title = phrase;
    }
  }
  return { title, company, excludedCompany };
}

export function parseRequirementsFromMessage(
  message: string,
  current: AgentRequirements,
): { updated: AgentRequirements; changedKeys: string[] } {
  const next: AgentRequirements = { ...current };
  const changedKeys: string[] = [];

  const roleKv = message.match(/(?:role|title|position)\s*[:=]\s*([^,\n;]+)/i);
  const rawRolePhrase =
    roleKv?.[1]?.trim() ||
    message.match(/looking\s+for\s+(?:me\s+)?([a-z0-9+#.\s/-]{2,48}?)(?:\s+(?:jobs?|roles?|openings?))?(?:\s+in\s+|\s+at\s+|\s+and\s+|,|$)/i)?.[1]?.trim() ||
    message.match(/\bapply\s+to\s+([a-z0-9+#.\s/-]{2,48}?)(?:\s+(?:jobs?|roles?|openings?))(?:\s+in\s+|\s+at\s+|\s+and\s+|,|$)/i)?.[1]?.trim() ||
    message.match(/(?:search|find)\s+(?:for\s+)?(?:me\s+)?([a-z0-9+#.\s/-]{2,48}?)(?:\s+(?:jobs?|roles?|openings?))?(?:\s+in\s+|\s+at\s+|\s+and\s+|,|$)/i)?.[1]?.trim();

  const rolePhrase = rawRolePhrase
    ? rawRolePhrase
        .replace(/^(?:me|some|any|all|the|a|an)\s+/i, '')
        .replace(/^(?:remote|hybrid|on-?site|wfh)\s+/i, '')
        .replace(/\b(jobs?|roles?|openings?)\b$/i, '')
        .trim()
    : '';

  if (
    rolePhrase &&
    !/^(out|the|my|all|any|some|more|matching|related|out\s+the|jobs?|roles?|openings?|page|form|login|screen|portal|this|here|me|remote|hybrid|on-?site|wfh)$/i.test(
      rolePhrase,
    ) &&
    !/\b(related\s+to|my\s+profile|and\s+apply|and\s+then|out\s+the|this\s+form|fill\s+this)\b/i.test(rolePhrase) &&
    rolePhrase.length >= 2 &&
    rolePhrase.length <= 50
  ) {
    if (rolePhrase !== next.targetRole) {
      next.targetRole = rolePhrase;
      changedKeys.push('targetRole');
    }
  }

  const locKv = message.match(/(?:location|city)\s*[:=]\s*([^,\n;]+)/i);
  const locPhrase =
    locKv?.[1]?.trim() ||
    message.match(KNOWN_LOCATION_RE)?.[1]?.trim();
  if (locPhrase && locPhrase !== next.location) {
    next.location = locPhrase;
    changedKeys.push('location');
  }

  const salaryMatch = message.match(
    /(?:ctc|salary|package|expected\s*ctc|compensation)\s*[:=]?\s*([0-9]+(?:\.[0-9]+)?(?:\s*-\s*[0-9]+(?:\.[0-9]+)?)?\s*(?:lpa|lakhs?|k|cr|crore|usd|\$|inr)?)/i,
  );
  if (salaryMatch?.[1]) {
    const val = salaryMatch[1].trim();
    if (val && val !== next.minSalary) {
      next.minSalary = val;
      changedKeys.push('minSalary');
    }
  }

  const noticeMatch = message.match(
    /(?:notice(?:\s*period)?|joining)\s*[:=]?\s*(immediate(?:ly)?|serving|[0-9]+\s*(?:days?|weeks?|months?))/i,
  );
  if (noticeMatch?.[1]) {
    const val = noticeMatch[1].trim();
    if (val && val !== next.noticePeriod) {
      next.noticePeriod = val;
      changedKeys.push('noticePeriod');
    }
  }

  const modeMatch = message.match(/\b(remote|hybrid|on-?site|wfh)\b/i);
  if (modeMatch?.[1]) {
    const val = modeMatch[1].toLowerCase() === 'wfh' ? 'Remote' : modeMatch[1];
    if (val.toLowerCase() !== next.workMode.toLowerCase()) {
      next.workMode = val;
      changedKeys.push('workMode');
    }
    if (!next.location && /remote/i.test(val)) {
      next.location = 'remote';
      changedKeys.push('location');
    }
  }

  if (/\b(?:pause|ask|review)\s+before\s+submit\b/i.test(message)) {
    if (!next.pauseBeforeSubmit) {
      next.pauseBeforeSubmit = true;
      changedKeys.push('pauseBeforeSubmit');
    }
  } else if (/\bauto[\s-]?submit\b/i.test(message)) {
    if (next.pauseBeforeSubmit) {
      next.pauseBeforeSubmit = false;
      changedKeys.push('pauseBeforeSubmit');
    }
  }

  // Human CAPTCHA verification pause is always enforced for compliance.
  next.pauseOnCaptcha = true;

  return { updated: next, changedKeys };
}

export function classifyAgentIntent(message: string, changedKeys: string[] = []): AgentIntent {
  const lower = message.trim().toLowerCase();
  if (!lower) return { kind: 'help_or_chat' };

  const wantsSearch =
    /\b(search|find(?:\s+out)?|discover|fetch|look\s+for|get\s+jobs|show\s+openings|related\s+to\s+(?:my\s+)?profile|matching\s+(?:my\s+)?(?:jobs|roles|profile)|based\s+on\s+(?:my\s+)?profile|for\s+my\s+profile|profile\s+se\s+related|mere\s+profile|profile\s+ke\s+(?:hisab|according|basis)|dhoondh|dhundh)\b/i.test(
      lower,
    );
  const wantsApply =
    /\b(apply|applied|aply|submit|start\s+agent|run\s+agent|auto[\s-]?apply|click\s+apply|apply\s*(?:karo|kar\s*do|krdo|kardo))\b/i.test(
      lower,
    );
  const wantsFill = /\b(fill|autofill|auto-fill|populate|complete\s+(?:the\s+)?form|upload\s+resume|attach\s+resume)\b/i.test(
    lower,
  );
  const countMatch = lower.match(/\b([1-9]|1[0-9]|20)\s+(?:matching\s+)?jobs?\b/);
  const maxJobs = countMatch ? Number(countMatch[1]) : undefined;

  // Treat "logged in, now apply for jobs related to my profile" as a real task instead of just "continue".
  if (
    /^(continue|resume|done|solved|i\s*solved|logged\s*in|verified|proceed|go\s*ahead)\b/i.test(lower) &&
    !(wantsSearch || wantsApply || wantsFill)
  ) {
    return { kind: 'continue' };
  }
  if (/\b(save\s+session|save\s+login|remember\s+login|keep\s+cookies)\b/i.test(lower)) {
    return { kind: 'save_session' };
  }
  if (/\b(open\s+login|login\s+page|sign\s*-?\s*in\s+page|go\s+to\s+login|help\s+me\s+log\s*in)\b/i.test(lower)) {
    return { kind: 'open_login' };
  }
  const navMatch = message.match(/(?:go\s+to|open|visit|navigate\s+to)\s+(https?:\/\/\S+|[a-z0-9-]+(?:\.[a-z]{2,})+\S*)/i);
  if (navMatch?.[1]) {
    const normalized = normalizeTargetUrl(navMatch[1]);
    if (normalized) return { kind: 'navigate', url: normalized };
  }
  if (/^https?:\/\/\S+$/i.test(message.trim())) {
    return { kind: 'navigate', url: message.trim() };
  }
  if (/\b(go\s+back|previous\s+page|back\s+page|step\s+back)\b/i.test(lower)) {
    return { kind: 'go_back' };
  }
  if (/\b(reload|refresh(?:\s+page|\s+browser)?)\b/i.test(lower)) {
    return { kind: 'reload' };
  }
  if (/\b(scroll\s+down|page\s+down|move\s+down|see\s+more)\b/i.test(lower)) {
    return { kind: 'scroll', deltaY: 560 };
  }
  if (/\b(scroll\s+up|page\s+up|back\s+to\s+top|scroll\s+top)\b/i.test(lower)) {
    return { kind: 'scroll', deltaY: -560 };
  }
  const markClickMatch = lower.match(/^(?:click|tap|press|select|open)\s*(?:#|mark\s+|element\s+)(\d{1,3})\b/);
  if (markClickMatch?.[1]) {
    return { kind: 'click_target', markId: Number(markClickMatch[1]) };
  }
  const namedClickMatch = message.trim().match(/^(?:click(?:\s+on)?|tap|press)\s+["']?([^"'\n]{2,50})["']?$/i);
  if (namedClickMatch?.[1] && !/^(apply|submit|form|jobs?|next)$/i.test(namedClickMatch[1].trim())) {
    return { kind: 'click_target', query: namedClickMatch[1].trim() };
  }

  if (wantsSearch && wantsApply) {
    return { kind: 'find_and_apply', maxJobs };
  }
  if (wantsFill && !wantsSearch) {
    return { kind: 'fill_form' };
  }
  if (wantsSearch) {
    return { kind: 'search_jobs' };
  }
  if (wantsApply) {
    return { kind: 'apply_jobs', maxJobs };
  }
  if (/^open\s+(?:the\s+)?[a-z0-9+#]/i.test(lower) && !/\b(login|settings|account|tab|window|browser)\b/i.test(lower)) {
    return { kind: 'apply_jobs', maxJobs: 1 };
  }
  if (/\b(inspect|analyze|analyse|scan|what'?s\s+on|read\s+page|check\s+page|fields)\b/i.test(lower)) {
    return { kind: 'inspect' };
  }
  if (changedKeys.length > 0) {
    return { kind: 'set_requirements' };
  }
  return { kind: 'help_or_chat' };
}

function buildDefaultRequirements(profile: CandidateProfile): AgentRequirements {
  const cleanHeadline =
    profile.headline && profile.headline.trim().length <= 42 && !/[|@]/.test(profile.headline)
      ? profile.headline.trim()
      : '';
  const derivedRole =
    profile.preferredRoles[0] ||
    cleanHeadline ||
    (profile.skills.length > 0 ? `${profile.skills.slice(0, 2).join(' ')} Developer` : '') ||
    'Software Engineer';
  return {
    targetRole: derivedRole,
    location: profile.preferredLocations[0] || profile.location || '',
    minSalary: profile.expectedCtc || '',
    noticePeriod: profile.noticePeriod || '',
    workMode: profile.workModePreference || '',
    autoFillProfile: true,
    pauseOnCaptcha: true,
    pauseBeforeSubmit: true,
    maxJobsPerBatch: 5,
    customNotes: profile.summary || '',
  };
}

function isAuthOrAccountSettingsUrl(rawUrl: string): boolean {
  return /(\/login|\/signin|\/sign-in|\/auth|\/nlogin|\/settings|\/account|secure\.indeed\.com|accounts\.google)/i.test(
    rawUrl,
  );
}

function isStrictAuthUrl(rawUrl: string): boolean {
  return /(\/login|\/signin|\/sign-in|\/auth\b|\/nlogin|accounts\.google)/i.test(rawUrl);
}

function isAuthenticatedDashboardUrl(rawUrl: string): boolean {
  return /(\/settings\/account|\/account\/settings|\/dashboard|\/mnjuser\/homepage|\/myjobs|my\.indeed\.com)/i.test(
    rawUrl,
  );
}

const CITY_ALIASES: Record<string, string[]> = {
  bengaluru: ['Bangalore'],
  bangalore: ['Bengaluru'],
  gurugram: ['Gurgaon'],
  gurgaon: ['Gurugram'],
  mumbai: ['Bombay'],
  chennai: ['Madras'],
};

/** The resume goes only into the resume upload, never into "Cover letter", "Photo" or "Certificates". */
export function isResumeUpload(control: AgentDomControl, all: AgentDomControl[]): boolean {
  const describe = (c: AgentDomControl) =>
    `${c.groupLabel ?? ''} ${c.label} ${c.name} ${c.id} ${c.dataTestId} ${c.placeholder}`.replace(/[_-]+/g, ' ');
  const isResume = (c: AgentDomControl) => /\b(?:resumes?|cv|curriculum)\b|résumé/i.test(describe(c));
  if (isResume(control)) return true;
  if (/\b(?:cover|letter|photo|picture|avatar|portfolio|transcript|certificates?|passport|identity|samples?|additional|other|supporting)\b/i.test(describe(control))) {
    return false;
  }
  return !all.some((c) => c !== control && c.type === 'file' && isResume(c));
}

function isApplicationFormControl(control: AgentDomControl): boolean {
  const isCombo = control.role === 'combobox' || control.customCombobox === true;
  return (
    (['input', 'textarea', 'select'].includes(control.tag) || isCombo) &&
    !control.inSearchOrNavChrome &&
    !['search', 'checkbox', 'radio', 'submit'].includes(control.type) &&
    (isCombo || control.type !== 'button')
  );
}

function hasRealApplicationForm(controls: AgentDomControl[]): boolean {
  const appInputs = controls.filter((c) => isApplicationFormControl(c));
  const choiceControls = controls.filter(
    (c) => !c.inSearchOrNavChrome && (c.type === 'radio' || c.role === 'radio' || c.type === 'checkbox' || c.role === 'checkbox'),
  );
  if (appInputs.some((c) => c.tag === 'input' && c.type === 'file')) return true;
  if (
    controls.some(
      (c) =>
        !c.inSearchOrNavChrome &&
        (c.tag === 'button' || c.tag === 'a' || c.type === 'submit' || c.type === 'button') &&
        /\b(submit|send\s+application|finish\s+application|complete\s+application|continue|next(?:\s+step)?|save\s*(?:&|and)\s*continue|proceed|review(?:\s+your\s+application)?)\b/i.test(
          `${c.text} ${c.label}`,
        ),
    )
  ) {
    return appInputs.length >= 1 || choiceControls.length >= 1;
  }
  if (appInputs.length >= 2) return true;
  return appInputs.some((c) =>
    /(email|tel|given-name|family-name|address-level2|full[_\s-]*name|first[_\s-]*name|last[_\s-]*name|phone|mobile|resume|cover[_\s-]*letter|current[_\s-]*ctc|expected[_\s-]*ctc|notice|experience|locality|postal)/i.test(
      `${c.autocomplete} ${c.label} ${c.placeholder} ${c.name} ${c.id}`,
    ),
  );
}

function buildInitialPlan(platformName: string): AgentPlanStep[] {
  return [
    { id: 'login', title: `Sign in to ${platformName}`, status: 'pending' },
    { id: 'search', title: 'Find matching openings', status: 'pending' },
    { id: 'fill', title: 'Fill application & upload resume', status: 'pending' },
    { id: 'review', title: 'Human CAPTCHA / final review', status: 'pending' },
  ];
}

/**
 * Ads and videos the live browser never downloads. The browser itself applies this list: routing every
 * request through Node instead would switch off its cache and make every page load slow. The patterns
 * match host names only, so CAPTCHA hosts are never blocked.
 */
const BLOCKED_URL_PATTERNS = [
  '*://doubleclick.net/*',
  '*://*.doubleclick.net/*',
  '*://*.googlesyndication.com/*',
  '*://adservice.google.*/*',
  '*.mp4',
  '*.mp4?*',
  '*.webm',
  '*.webm?*',
  '*.m3u8',
  '*.m3u8?*',
];

const SCREENCAST_OPTIONS = {
  format: 'jpeg' as const,
  quality: 60,
  maxWidth: VIEWPORT_WIDTH,
  maxHeight: VIEWPORT_HEIGHT,
  // Every frame: skipping some here can lose the last one, which leaves an old picture on screen.
  everyNthFrame: 1,
};

/** The live view sends at most one picture in this many milliseconds, and always sends the newest one last. */
const MIN_FRAME_GAP_MS = 40;

function normalizeSameSite(raw: unknown): 'Strict' | 'Lax' | 'None' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'strict') return 'Strict';
  if (s === 'none' || s === 'no_restriction' || s === 'unspecified') return 'None';
  return 'Lax';
}

function normalizeCookieDomain(rawDomain: unknown, fallbackDomain: string): string {
  const cleanedFallback = fallbackDomain
    .split('/')[0]
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  const safeFallback = /^[a-z0-9.-]+$/i.test(cleanedFallback) ? `.${cleanedFallback}` : '';
  const candidate = String(rawDomain ?? '').trim().toLowerCase();
  if (!candidate) return safeFallback;
  if (!/^[a-z0-9.-]+$/i.test(candidate)) return safeFallback;
  return candidate;
}

/** Parses Cookie-Editor/EditThisCookie JSON, Playwright storageState JSON, or raw Cookie header text. */
export function parseAndNormalizeImportedCookies(
  rawInput: string,
  defaultDomain: string,
): PortalStorageState {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Paste exported cookies JSON or a raw Cookie header first.');
  }

  const cookies: Array<Record<string, unknown>> = [];
  let origins: PortalStorageState['origins'] | undefined;

  const normalizeCookieObj = (item: Record<string, unknown>) => {
    const name = String(item.name ?? '').trim();
    const value = item.value !== undefined && item.value !== null ? String(item.value) : '';
    if (!name || /[\r\n;]/.test(name) || /[\r\n]/.test(value)) return;
    const domain = normalizeCookieDomain(item.domain, defaultDomain);
    if (!domain) return;
    const rawExp = item.expires ?? item.expirationDate;
    let expires: number | undefined;
    if (typeof rawExp === 'number' && Number.isFinite(rawExp) && rawExp > 0) {
      expires = rawExp > 1e12 ? Math.floor(rawExp / 1000) : rawExp;
    }
    const sameSite = normalizeSameSite(item.sameSite);
    const secure = sameSite === 'None' ? true : Boolean(item.secure ?? true);
    cookies.push({
      name,
      value,
      domain,
      path: typeof item.path === 'string' && item.path.startsWith('/') ? item.path : '/',
      httpOnly: Boolean(item.httpOnly ?? false),
      secure,
      sameSite,
      ...(expires ? { expires } : {}),
    });
  };

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (entry && typeof entry === 'object') {
            normalizeCookieObj(entry as Record<string, unknown>);
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.cookies)) {
          for (const entry of obj.cookies) {
            if (entry && typeof entry === 'object') {
              normalizeCookieObj(entry as Record<string, unknown>);
            }
          }
        }
        if (Array.isArray(obj.origins)) {
          origins = obj.origins.filter(
            (o): o is NonNullable<PortalStorageState['origins']>[number] =>
              Boolean(o && typeof o === 'object' && typeof (o as { origin?: unknown }).origin === 'string'),
          );
        }
      }
    } catch {
      throw new Error('Invalid JSON format. Copy the full cookies JSON array from Cookie-Editor or paste a raw Cookie: header string.');
    }
  } else {
    const cleanedHeader = trimmed.replace(/^cookie\s*:\s*/i, '');
    const ignoredAttrs = new Set(['path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly']);
    for (const part of cleanedHeader.split(';')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = part.slice(0, eqIdx).trim();
      const value = part.slice(eqIdx + 1).trim();
      if (!name || ignoredAttrs.has(name.toLowerCase())) continue;
      normalizeCookieObj({ name, value, domain: normalizeCookieDomain('', defaultDomain), secure: true, sameSite: 'Lax' });
    }
  }

  if (cookies.length === 0) {
    throw new Error('No valid cookies found. Export JSON via Cookie-Editor or paste a Cookie header from DevTools.');
  }

  return { cookies, ...(origins ? { origins } : {}) };
}

export class BrowserAgentService {
  private sessions = new Map<string, ManagedSession>();
  private launchingSessions = new Map<string, Promise<AgentSessionSnapshot>>();
  private channelEmitters = new Map<string, EventEmitter>();
  private channelSubscriberCounts = new Map<string, number>();
  private attachedPageListenersSet = new WeakSet<Page>();
  private crashedPagesSet = new WeakSet<Page>();

  /** Called when the person finished a human check, so a search that waited for it can go on. */
  onHumanCheckDone?: (user: AuthUser, platform: PlatformName) => Promise<boolean>;

  /** Called when the user sends a slash command (/help, /profile, /apply, /status, /report, /stop). */
  onCrewCommand?: (user: AuthUser, platform: PlatformName, rawMessage: string) => Promise<string | null>;

  constructor(private readonly store: DataStoreService) {}

  private sessionKey(userId: string, platform: PlatformName): string {
    return `${userId}::${platform}`;
  }

  private getChannelEmitter(key: string): EventEmitter {
    let emitter = this.channelEmitters.get(key);
    if (!emitter) {
      emitter = new EventEmitter();
      emitter.setMaxListeners(50);
      this.channelEmitters.set(key, emitter);
    }
    return emitter;
  }

  private getSubscriberCount(key: string): number {
    return this.channelSubscriberCounts.get(key) ?? 0;
  }

  /** Work in progress, or a task that waits for the user. Such a browser stays open when nobody watches it. */
  private hasOpenWork(session: ManagedSession): boolean {
    return (
      session.status === 'working' ||
      this.isClaudeWorking(session) ||
      Boolean(session.pauseReason && session.claude?.waiting) ||
      [...(session.claude?.sites.keys() ?? [])].some((site) => {
        const other = this.sessions.get(this.sessionKey(session.user.id, site));
        return Boolean(other && this.isClaudeWorking(other));
      })
    );
  }

  private async evictIdleUserSessions(userId: string, keepKey: string): Promise<void> {
    for (const [key, sess] of this.sessions.entries()) {
      if (key === keepKey || sess.user.id !== userId) continue;
      if (sess.isBackgroundWorker) continue;
      const isBusy =
        this.hasOpenWork(sess) || Boolean(sess.batchQueue && sess.batchQueue.completed < sess.batchQueue.total);
      if (!isBusy && this.getSubscriberCount(key) === 0) {
        await this.closeSession(userId, sess.platform).catch(() => undefined);
      }
    }
  }

  private async launchPersistentSessionContext(profileDir: string): Promise<BrowserContext> {
    await fs.mkdir(profileDir, { recursive: true });
    for (const lockName of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
      await fs.rm(path.join(profileDir, lockName), { force: true }).catch(() => undefined);
    }

    const candidates = resolveChromiumChannels();
    let lastError: unknown;
    for (const channel of candidates) {
      try {
        const ctx = await chromium.launchPersistentContext(profileDir, {
          headless: true,
          channel,
          locale: 'en-IN',
          timezoneId: 'Asia/Kolkata',
          viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
          args: getChromiumLaunchArgs(),
        });
        await ctx
          .addInitScript(() => {
            try {
              Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
              Object.defineProperty(navigator, 'languages', { get: () => ['en-IN', 'en-US', 'en'] });
              if (!(window as unknown as { chrome?: unknown }).chrome) {
                (window as unknown as { chrome?: unknown }).chrome = { runtime: {} };
              }
            } catch {
              // ignore non-configurable browser properties
            }
          })
          .catch(() => undefined);
        return ctx;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Failed to launch Chromium browser');
  }

  private toSnapshot(session: ManagedSession, includeFrame = false): AgentSessionSnapshot {
    const adapter = getPlatformAdapter(session.platform);
    return {
      platform: session.platform,
      platformName: adapter.name,
      domain: adapter.domain,
      activeProvider: session.activeProvider,
      activeModel: session.activeModel,
      // Single actions set "ready" when they end; for the user the agent works until its task ends.
      status: session.status === 'ready' && this.isClaudeWorking(session) ? 'working' : session.status,
      awaitingAnswer: Boolean(session.pauseReason) && session.claude?.waiting === 'question',
      awaitingSave: session.pauseReason === 'review' && (session.builtIn?.waiting === 'yes' || this.waitsForSave(session)),
      currentUrl: session.currentUrl,
      pageTitle: session.pageTitle,
      canGoBack: session.historyBackStack.length > 0,
      canGoForward: session.historyForwardStack.length > 0,
      sessionSaved: session.sessionSaved,
      pauseReason: session.pauseReason,
      pauseMessage: session.pauseMessage,
      cursor: { ...session.cursor },
      requirements: { ...session.requirements },
      plan: session.plan.map((p) => ({ ...p })),
      messages: session.messages.slice(-80),
      lastControlsCount: session.lastControlsCount,
      extractedCount: session.extractedCount,
      batchQueue: session.batchQueue
        ? {
            ...session.batchQueue,
            pendingJobIds: [...session.batchQueue.pendingJobIds],
            parallelWorkers: session.batchQueue.parallelWorkers
              ? session.batchQueue.parallelWorkers.map((w) => ({ ...w }))
              : undefined,
          }
        : null,
      filledReview: session.filledReview ? session.filledReview.map((item) => ({ ...item })) : undefined,
      latestFrame: includeFrame ? session.latestFrame : null,
    };
  }

  /** Return active sessions for this user without starting any browser (used by the Queue page). */
  getActiveRuns(userId: string): Array<Omit<AgentSessionSnapshot, 'latestFrame'>> {
    const out: Array<Omit<AgentSessionSnapshot, 'latestFrame'>> = [];
    for (const session of this.sessions.values()) {
      if (session.user.id !== userId) continue;
      const isBusy =
        Boolean(session.batchQueue) ||
        this.isClaudeWorking(session) ||
        ['working', 'waiting_captcha', 'waiting_login', 'waiting_review'].includes(session.status);
      if (!isBusy) continue;
      const { latestFrame: _f, ...rest } = this.toSnapshot(session, false);
      out.push(rest);
    }
    return out;
  }

  async syncConfigForUser(userId: string): Promise<void> {
    const cfg = await this.store.getAgentConfigView(userId);
    const model = cfg.model || getProviderMeta(cfg.provider).defaultModel;
    for (const session of this.sessions.values()) {
      if (session.user.id === userId) {
        session.activeProvider = cfg.provider;
        session.activeModel = model;
        this.emitState(session);
      }
    }
  }

  private syncWorkerStatusIntoRoot(workerSession: ManagedSession): void {
    const root = workerSession.parentSession;
    const jobId = workerSession.workerJobId;
    if (!root || !jobId || !root.batchQueue || !root.parallelWorkers) return;
    const rec = root.parallelWorkers.get(jobId);
    if (!rec) return;

    rec.workerSession.currentUrl = workerSession.page?.url() || workerSession.currentUrl;
    if (!rec.settled) {
      rec.status =
        workerSession.pauseReason === 'captcha'
          ? 'waiting_captcha'
          : workerSession.pauseReason === 'login'
            ? 'waiting_login'
            : workerSession.pauseReason === 'review'
              ? 'waiting_review'
              : 'applying';
      rec.detail = workerSession.cursor?.label || rec.detail;
    }

    root.batchQueue.parallelWorkers = Array.from(root.parallelWorkers.values()).map((r) => ({
      jobId: r.job.id,
      jobTitle: r.job.title,
      company: r.job.company,
      status: r.status,
      detail: r.detail,
      currentUrl: r.workerSession.currentUrl,
    }));
    const event: AgentStreamEvent = { type: 'state', snapshot: this.toSnapshot(root, false) };
    root.emitter.emit('event', event);
  }

  private emitState(session: ManagedSession): void {
    if (session.isBackgroundWorker) {
      this.syncWorkerStatusIntoRoot(session);
      return;
    }
    const event: AgentStreamEvent = { type: 'state', snapshot: this.toSnapshot(session, false) };
    session.emitter.emit('event', event);
  }

  private emitCursor(session: ManagedSession): void {
    if (session.isBackgroundWorker) return;
    const event: AgentStreamEvent = { type: 'cursor', cursor: { ...session.cursor } };
    session.emitter.emit('event', event);
  }

  private pushMessage(
    session: ManagedSession,
    msg: Omit<AgentChatMessage, 'id' | 'timestamp'>,
  ): AgentChatMessage {
    const item: AgentChatMessage = {
      id: uid('msg'),
      timestamp: nowIso(),
      ...msg,
    };
    session.messages.push(item);
    if (session.messages.length > 100) {
      session.messages = session.messages.slice(-80);
    }
    this.emitState(session);
    return item;
  }

  private updatePlanStep(
    session: ManagedSession,
    stepId: string,
    status: AgentPlanStep['status'],
    detail?: string,
  ): void {
    if (stepId === 'search') this.showJobSteps(session);
    session.plan = session.plan.map((step) => {
      if (step.id === stepId) return { ...step, status, detail: detail ?? step.detail };
      // Company forms are open to everyone: once the work goes on, signing in was not needed.
      if (session.platform === 'company_ats' && step.id === 'login' && step.status === 'pending' && status !== 'pending') {
        return { ...step, status: 'done' as const, detail: 'Not needed' };
      }
      return step;
    });
    this.emitState(session);
  }

  /** Work on a site profile has its own steps: it is neither a job search nor an application. */
  private showProfileSteps(session: ManagedSession): void {
    session.plan = [
      ...session.plan.filter((step) => step.id === 'login'),
      { id: 'fill', title: 'Compare your profile', status: 'in_progress' },
      { id: PROFILE_SAVE_STEP, title: 'Save after your yes', status: 'pending' },
    ];
    this.emitState(session);
  }

  private showJobSteps(session: ManagedSession): void {
    if (!session.plan.some((step) => step.id === PROFILE_SAVE_STEP)) return;
    const login = session.plan.find((step) => step.id === 'login');
    session.plan = buildInitialPlan(getPlatformAdapter(session.platform).name).map((step) => (step.id === 'login' && login ? login : step));
  }

  private clearIdleTimer(session: ManagedSession): void {
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
  }

  private scheduleIdleCleanup(session: ManagedSession): void {
    this.clearIdleTimer(session);
    if (this.getSubscriberCount(session.key) > 0) return;
    session.idleTimer = setTimeout(() => {
      if (this.getSubscriberCount(session.key) === 0) {
        if (this.hasOpenWork(session)) {
          this.scheduleIdleCleanup(session);
          return;
        }
        void this.closeSession(session.user.id, session.platform);
      }
    }, 90 * 1000);
  }

  private async applyDynamicUserAgentOverride(cdp: CDPSession): Promise<void> {
    try {
      const evalRes = (await cdp.send('Runtime.evaluate', {
        expression: 'navigator.userAgent',
        returnByValue: true,
      })) as { result?: { value?: string } };
      const rawUa = evalRes?.result?.value;
      if (!rawUa || !/HeadlessChrome\//i.test(rawUa)) return;
      const cleanUa = rawUa.replace(/HeadlessChrome\//gi, 'Chrome/');
      const verMatch = cleanUa.match(/Chrome\/((\d+)\.\d+\.\d+\.\d+)/i);
      const fullVersion = verMatch?.[1] ?? '136.0.0.0';
      const major = verMatch?.[2] ?? '136';
      const isLinux = process.platform === 'linux';
      await cdp
        .send('Network.setUserAgentOverride', {
          userAgent: cleanUa,
          acceptLanguage: 'en-IN,en-US;q=0.9,en;q=0.8',
          platform: isLinux ? 'Linux x86_64' : 'Win32',
          userAgentMetadata: {
            brands: [
              { brand: 'Chromium', version: major },
              { brand: 'Google Chrome', version: major },
              { brand: 'Not_A Brand', version: '24' },
            ],
            fullVersion,
            platform: isLinux ? 'Linux' : 'Windows',
            platformVersion: isLinux ? '6.1.0' : '15.0.0',
            architecture: 'x86',
            model: '',
            mobile: false,
            bitness: '64',
            wow64: false,
          },
        })
        .catch(() => undefined);
    } catch {
      // ignore if CDP context closed during attach
    }
  }

  private async attachPageListeners(session: ManagedSession, page: Page): Promise<void> {
    if (!session.context || page.isClosed()) return;
    session.page = page;
    session.lastWheelPoint = null;
    if (session.cdp) {
      const prevCdp = session.cdp;
      session.cdp = null;
      await withTimeout(prevCdp.send('Page.stopScreencast'), 1500).catch(() => undefined);
      await withTimeout(prevCdp.detach(), 1500).catch(() => undefined);
    }

    let cdp: CDPSession | null = null;
    try {
      cdp = await withTimeout(session.context.newCDPSession(page), 4000);
      session.cdp = cdp;
      await withTimeout(this.applyDynamicUserAgentOverride(cdp), 2000).catch(() => undefined);

      cdp.on('Page.screencastFrame', (params) => {
        void cdp!.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => undefined);
        if (session.page !== page) return;
        session.latestFrame = params.data;
        session.lastFrameAt = Date.now();
        try {
          session.currentUrl = page.url() || session.currentUrl;
        } catch {
          // ignore closed page url read
        }
        this.emitLatestFrame(session);
      });

      await withTimeout(cdp.send('Page.startScreencast', SCREENCAST_OPTIONS), 4000);
    } catch {
      if (cdp && session.cdp === cdp) {
        session.cdp = null;
      }
      if (cdp) {
        await withTimeout(cdp.detach(), 1000).catch(() => undefined);
      }
    }

    if (this.attachedPageListenersSet.has(page)) {
      try {
        session.currentUrl = page.url() || session.currentUrl;
      } catch {
        // ignore
      }
      session.pageTitle = await withTimeout(page.title(), 2000).catch(() => session.pageTitle);
      return;
    }
    this.attachedPageListenersSet.add(page);

    page.on('crash', () => {
      this.crashedPagesSet.add(page);
      if (session.cdp) {
        const prevCdp = session.cdp;
        session.cdp = null;
        void withTimeout(prevCdp.detach(), 1000).catch(() => undefined);
      }
      if (session.page === page) {
        session.page = null;
        session.status = 'error';
        session.pauseMessage = 'Browser tab crashed due to low memory; it will restart automatically on the next action.';
        this.emitState(session);
      }
    });

    page.on('close', () => {
      session.workerOwnedPages?.delete(page);
      if (session.page === page && session.context && !session.isBackgroundWorker) {
        const remaining = session.context
          .pages()
          .filter((p) => !p.isClosed() && p !== page && !session.workerOwnedPages?.has(p));
        const fallback = remaining[remaining.length - 1] ?? null;
        if (fallback) {
          void this.attachPageListeners(session, fallback).catch(() => undefined);
        }
      }
    });

    page.on('framenavigated', async (frame) => {
      try {
        if (frame !== page.mainFrame() || session.page !== page || page.isClosed()) return;
        const url = page.url();
        if (url && url !== 'about:blank' && url !== session.currentUrl) {
          if (session.currentUrl && session.currentUrl !== 'about:blank') {
            session.historyBackStack.push(session.currentUrl);
            if (session.historyBackStack.length > 30) session.historyBackStack.shift();
          }
          session.currentUrl = url;
          session.pageTitle = await withTimeout(page.title(), 2000).catch(() => session.pageTitle);
          this.emitState(session);
          this.scheduleFallbackFrame(session, 350);
        }
      } catch {
        // ignore detached frame/navigation races
      }
    });

    page.on('load', async () => {
      try {
        if (session.page !== page || page.isClosed()) return;
        session.currentUrl = page.url() || session.currentUrl;
        session.pageTitle = await withTimeout(page.title(), 2000).catch(() => session.pageTitle);
        if (session.status === 'connecting') {
          session.status = 'ready';
        }
        this.emitState(session);
        this.scheduleFallbackFrame(session, 350);
      } catch {
        // ignore detached load races
      }
    });
  }

  /** Sends the newest picture now, or as soon as the minimum gap has passed, so the last one is never lost. */
  private emitLatestFrame(session: ManagedSession): void {
    if (session.frameTimer || !session.latestFrame) return;
    const send = () => {
      session.frameTimer = null;
      if (!session.latestFrame) return;
      session.lastFrameEmitAt = Date.now();
      session.emitter.emit('event', {
        type: 'frame',
        data: session.latestFrame,
        width: VIEWPORT_WIDTH,
        height: VIEWPORT_HEIGHT,
        url: session.currentUrl,
        title: session.pageTitle,
      } satisfies AgentStreamEvent);
    };
    const wait = MIN_FRAME_GAP_MS - (Date.now() - (session.lastFrameEmitAt ?? 0));
    if (wait <= 0) {
      send();
    } else {
      session.frameTimer = setTimeout(send, wait);
    }
  }

  /** Lets the browser drop ads and videos by itself. The CDP session must stay attached for this to hold. */
  private async blockHeavyRequests(context: BrowserContext, page: Page): Promise<void> {
    try {
      const cdp = await withTimeout(context.newCDPSession(page), 4000);
      await withTimeout(cdp.send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }), 2000);
      await withTimeout(cdp.send('Network.setBlockedURLs', { urls: BLOCKED_URL_PATTERNS }), 2000);
    } catch {
      // The page still works without the block list; it only loads ads as well.
    }
  }

  /**
   * Makes sure the newest picture is the current one. Restarting the stream makes the browser send a
   * fresh picture. A screenshot is only the last resort: one taken while a page loads can stop the
   * stream from sending pictures during scrolling for as long as that tab lives.
   */
  private async captureFallbackFrame(session: ManagedSession): Promise<void> {
    if (session.isBackgroundWorker) return;
    if (!session.page || session.page.isClosed() || session.fallbackInFlight) return;
    if (Date.now() - session.lastFrameAt < 180 && session.latestFrame) return;
    session.fallbackInFlight = true;
    try {
      const cdp = session.cdp;
      if (cdp) {
        const askedAt = Date.now();
        await withTimeout(cdp.send('Page.stopScreencast'), 1000).catch(() => undefined);
        await withTimeout(cdp.send('Page.startScreencast', SCREENCAST_OPTIONS), 1000).catch(() => undefined);
        while (session.cdp === cdp && Date.now() - askedAt < 1500) {
          if (session.lastFrameAt >= askedAt) return;
          await new Promise((resolve) => setTimeout(resolve, 15));
        }
        if (!session.page || session.page.isClosed()) return;
      }
      const buf = await session.page.screenshot({ type: 'jpeg', quality: 75, timeout: 5000 });
      session.latestFrame = buf.toString('base64');
      session.lastFrameAt = Date.now();
      this.emitLatestFrame(session);
    } catch {
      // ignore if navigating or closing
    } finally {
      session.fallbackInFlight = false;
    }
  }

  /**
   * Checks a little later that a new picture came, and asks for one if not. A check that is already
   * waiting is kept, so a stream that went silent is repaired even while the user keeps scrolling.
   */
  private scheduleFallbackFrame(session: ManagedSession, delayMs = 160): void {
    if (session.isBackgroundWorker || session.fallbackTimer) return;
    const scheduledAt = Date.now();
    session.fallbackTimer = setTimeout(() => {
      session.fallbackTimer = null;
      if (session.lastFrameAt < scheduledAt) {
        void this.captureFallbackFrame(session);
      }
    }, delayMs);
  }

  /**
   * Mouse moves and scrolls that are still waiting are joined into one, so the page never keeps scrolling
   * after the user has stopped. A click or key closes the group, so nothing is ever reordered around it.
   */
  private enqueuePointerInput(session: ManagedSession, input: WaitingPointerInput): Promise<void> {
    const waiting = session.waitingPointerInput;
    if (waiting && waiting.kind === input.kind) {
      waiting.x = input.x ?? waiting.x;
      waiting.y = input.y ?? waiting.y;
      waiting.deltaX += input.deltaX;
      waiting.deltaY += input.deltaY;
      return session.inputQueue;
    }
    const done = this.enqueueInput(session, async () => {
      if (session.waitingPointerInput === input) session.waitingPointerInput = null;
      if (!session.page || session.page.isClosed()) return;
      const point = typeof input.x === 'number' && typeof input.y === 'number' ? `${input.x},${input.y}` : null;
      // While scrolling the pointer rarely moves, so the extra move is sent only when it did.
      if (point && (input.kind === 'move' || point !== session.lastWheelPoint)) {
        await session.page.mouse.move(input.x!, input.y!);
      }
      session.lastWheelPoint = input.kind === 'wheel' && point ? point : null;
      if (input.kind === 'wheel') {
        await session.page.mouse.wheel(input.deltaX, input.deltaY);
        this.scheduleFallbackFrame(session, 120);
      }
    });
    session.waitingPointerInput = input;
    return done;
  }

  private enqueueInput(session: ManagedSession, task: () => Promise<void>): Promise<void> {
    session.waitingPointerInput = null;
    const next = session.inputQueue.then(task, task).catch(() => undefined);
    session.inputQueue = next;
    return next;
  }

  async ensureSession(
    user: AuthUser,
    platform: PlatformName,
    initialUrl?: string,
    options?: { waitForLoad?: boolean },
  ): Promise<AgentSessionSnapshot> {
    const waitForLoad = options?.waitForLoad ?? true;
    const key = this.sessionKey(user.id, platform);
    const existing = this.sessions.get(key);
    if (existing && existing.page && !existing.page.isClosed()) {
      this.clearIdleTimer(existing);
      const cfg = await this.store.getAgentConfigView(user.id);
      existing.activeProvider = cfg.provider;
      existing.activeModel = cfg.model || getProviderMeta(cfg.provider).defaultModel;
      if (initialUrl) {
        await this.navigate(user, platform, initialUrl);
      }
      return this.toSnapshot(existing, true);
    }

    const inflight = this.launchingSessions.get(key);
    if (inflight) {
      const snap = await inflight;
      if (initialUrl) {
        return this.navigate(user, platform, initialUrl);
      }
      return snap;
    }

    const launchPromise = this.createAndLaunchSession(user, platform, initialUrl, waitForLoad);
    this.launchingSessions.set(key, launchPromise);
    try {
      return await launchPromise;
    } finally {
      this.launchingSessions.delete(key);
    }
  }

  private async createAndLaunchSession(
    user: AuthUser,
    platform: PlatformName,
    initialUrl: string | undefined,
    waitForLoad: boolean,
  ): Promise<AgentSessionSnapshot> {
    const key = this.sessionKey(user.id, platform);
    await this.evictIdleUserSessions(user.id, key);
    const existing = this.sessions.get(key);

    const [profile, platforms, agentCfg, savedDbState] = await Promise.all([
      this.store.getProfile(user),
      this.store.getPlatforms(user),
      this.store.getAgentConfigView(user.id),
      this.store.loadPortalSessionState(user, platform),
    ]);
    const adapter = getPlatformAdapter(platform);
    const conn = platforms.find((p) => p.platform === platform);
    const sessionPath = this.store.getSessionFilePath(user.id, platform);
    const profileDir = this.store.getSessionProfileDir(user.id, platform);
    const storageMtime = await getFileMtimeMs(sessionPath);
    const profileCookiesPath = await resolveProfileCookiesFile(profileDir);
    const profileCookiesMtime = profileCookiesPath ? await getFileMtimeMs(profileCookiesPath) : null;
    const hasDbCookies = Boolean(savedDbState && savedDbState.cookies.length > 0);
    const hasSavedStorage = hasDbCookies || storageMtime !== null;
    const hasProfileCookies = profileCookiesPath !== null;
    const hasExistingSession = Boolean(
      (conn?.sessionSaved || hasSavedStorage) && (hasSavedStorage || hasProfileCookies),
    );

    const session: ManagedSession = {
      key,
      user,
      platform,
      activeProvider: agentCfg.provider,
      activeModel: agentCfg.model || getProviderMeta(agentCfg.provider).defaultModel,
      context: null,
      page: null,
      cdp: null,
      emitter: this.getChannelEmitter(key),
      subscriberCount: this.getSubscriberCount(key),
      status: 'connecting',
      currentUrl: initialUrl || (hasExistingSession ? adapter.baseUrl : adapter.loginUrl),
      pageTitle: `${adapter.name} — Connecting…`,
      historyBackStack: [],
      historyForwardStack: [],
      sessionSaved: hasExistingSession,
      sawAuthPage: false,
      pauseReason: null,
      pauseMessage: null,
      cursor: {
        visible: false,
        x: VIEWPORT_WIDTH / 2,
        y: VIEWPORT_HEIGHT / 2,
        clicking: false,
        mode: 'idle',
        label: 'ApplyPilot Agent Ready',
        highlightBox: null,
      },
      requirements: existing?.requirements ?? buildDefaultRequirements(profile),
      plan: existing?.plan ?? buildInitialPlan(adapter.name),
      messages: existing?.messages ?? [],
      lastControlsCount: 0,
      extractedCount: 0,
      batchQueue: null,
      queueRunEpoch: 0,
      queueNavigatedJobId: null,
      latestFrame: null,
      lastFrameAt: 0,
      fallbackTimer: null,
      fallbackInFlight: false,
      inputQueue: Promise.resolve(),
      abortWork: false,
      idleTimer: null,
    };

    this.sessions.set(key, session);

    try {
      const context = await this.launchPersistentSessionContext(profileDir);
      await context
        .addInitScript('window.__name = window.__name || function(target) { return target; };')
        .catch(() => undefined);

      // Hydrate session cookies/origins from database (or local file) when profile lacks cookies or DB is newer
      const shouldImportCookies =
        hasSavedStorage &&
        (this.store.mode !== 'local' || !hasProfileCookies || (storageMtime ?? 0) > (profileCookiesMtime ?? 0) + 1000);
      if (shouldImportCookies) {
        try {
          const stateToRestore =
            savedDbState ??
            (JSON.parse(await fs.readFile(sessionPath, 'utf-8')) as PortalStorageState);
          if (Array.isArray(stateToRestore.cookies) && stateToRestore.cookies.length > 0) {
            await context.addCookies(stateToRestore.cookies as never).catch(() => undefined);
          }
          if (Array.isArray(stateToRestore.origins) && stateToRestore.origins.length > 0) {
            const originMap = Object.fromEntries(
              stateToRestore.origins.map((entry) => [entry.origin, entry.localStorage ?? []]),
            );
            await context
              .addInitScript((map) => {
                try {
                  const entries = (map as Record<string, Array<{ name: string; value: string }>>)[
                    window.location.origin
                  ];
                  if (Array.isArray(entries)) {
                    for (const item of entries) {
                      if (item?.name && window.localStorage.getItem(item.name) === null) {
                        window.localStorage.setItem(item.name, item.value);
                      }
                    }
                  }
                } catch {
                  // ignore cross-origin storage errors
                }
              }, originMap)
              .catch(() => undefined);
          }
        } catch {
          // ignore malformed legacy state
        }
      }

      session.context = context;
      session.pendingBackgroundPages = 0;
      session.workerOwnedPages = new Set<Page>();
      session.parallelWorkers = new Map<string, ParallelWorkerRecord>();

      context.on('page', async (newPage) => {
        void this.blockHeavyRequests(context, newPage);
        try {
          if ((session.pendingBackgroundPages ?? 0) > 0) return;
          const opener = await newPage.opener().catch(() => null);
          if (opener && session.workerOwnedPages?.has(opener)) {
            session.workerOwnedPages.add(newPage);
            return;
          }
          await this.attachPageListeners(session, newPage).catch(() => undefined);
        } catch {
          // ignore detached popup race
        }
      });

      const openedPage = context.pages()[0];
      const page = openedPage ?? (await context.newPage());
      // A page made just now was already handled by the 'page' event above.
      if (openedPage) await this.blockHeavyRequests(context, openedPage);
      await this.attachPageListeners(session, page);

      const targetUrl =
        initialUrl ||
        (hasExistingSession && adapter.supportsSearch
          ? adapter.buildSearchUrl(session.requirements.targetRole, session.requirements.location)
          : adapter.loginUrl);

      if (isStrictAuthUrl(targetUrl)) {
        session.sawAuthPage = true;
      }

      session.currentUrl = targetUrl;
      if (session.messages.length === 0) {
        const providerMeta = getProviderMeta(session.activeProvider);
        this.pushMessage(session, {
          role: 'agent',
          kind: 'text',
          providerLabel: `${providerMeta.name}`,
          text: `Connected to ${adapter.name} (${adapter.domain}) using ${providerMeta.name}. Tell me your requirements or click an action below — I will move my cursor across the live browser on the left and pause on any CAPTCHA or final review.`,
        });
      }
      this.emitState(session);

      const loadPageAndDetect = async () => {
        try {
          await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
          session.pageTitle = (await page.title().catch(() => '')) || adapter.name;
          session.currentUrl = page.url() || targetUrl;
        } catch (navErr) {
          const msg = navErr instanceof Error ? navErr.message : 'Navigation timed out';
          if (!/ERR_ABORTED/i.test(msg)) {
            this.pushMessage(session, {
              role: 'system',
              kind: 'text',
              text: `Page load slowed (${msg.slice(0, 120)}). You can continue interacting on the left or reload.`,
            });
          }
        }

        if (page.isClosed()) return;
        await this.captureFallbackFrame(session);
        this.scheduleFallbackFrame(session, 900);

        const gate = await detectPortalGate(page);
        if (gate.kind === 'captcha') {
          session.status = 'waiting_captcha';
          session.pauseReason = 'captcha';
          session.pauseMessage = gate.reason;
          this.updatePlanStep(session, 'review', 'paused', 'Human verification required');
        } else if (gate.kind === 'login') {
          session.sawAuthPage = true;
          session.status = 'waiting_login';
          session.pauseReason = 'login';
          session.pauseMessage = `Sign in to ${adapter.name} in the left screen, then click Save Session.`;
          this.updatePlanStep(session, 'login', 'in_progress', 'Sign in on left pane');
        } else {
          session.status = 'ready';
          const signedInDom = await isSignedInPortalDom(page);
          if (hasExistingSession || isAuthenticatedDashboardUrl(session.currentUrl) || signedInDom) {
            session.sessionSaved = true;
            this.updatePlanStep(session, 'login', 'done', hasExistingSession ? 'Saved session loaded' : 'Signed in');
          }
        }
        this.emitState(session);
        await this.store
          .upsertPlatformConnection(user, platform, {
            isSelected: true,
            lastUsedAt: nowIso(),
          })
          .catch(() => undefined);
      };

      if (waitForLoad) {
        await loadPageAndDetect();
      } else {
        void loadPageAndDetect();
        this.scheduleFallbackFrame(session, 500);
      }

      return this.toSnapshot(session, true);
    } catch (err) {
      session.status = 'error';
      session.pauseMessage = err instanceof Error ? err.message : 'Failed to start browser studio';
      this.pushMessage(session, {
        role: 'system',
        kind: 'text',
        text: `Browser startup error: ${session.pauseMessage}`,
      });
      this.emitState(session);
      return this.toSnapshot(session, true);
    }
  }

  getSnapshot(userId: string, platform: PlatformName): AgentSessionSnapshot | null {
    const session = this.sessions.get(this.sessionKey(userId, platform));
    return session ? this.toSnapshot(session, true) : null;
  }

  async getDomMap(
    user: AuthUser,
    platform: PlatformName,
  ): Promise<{
    url: string;
    title: string;
    archetype: PageArchetype;
    elements: IndexedDomElement[];
  }> {
    const session = await this.getActivePage(user, platform);
    if (!session.page || session.page.isClosed()) {
      return {
        url: session.currentUrl,
        title: session.pageTitle,
        archetype: 'generic',
        elements: [],
      };
    }
    const [controls, bodyText, gate] = await Promise.all([
      this.inspectControls(session.page),
      session.page.evaluate(() => (document.body?.innerText ?? '').slice(0, 2000)).catch(() => ''),
      detectPortalGate(session.page),
    ]);
    session.lastControlsCount = controls.length;
    const elements = distillControlsToDomMap(controls, 48);
    const archetype = detectPageArchetype({
      url: session.page.url() || session.currentUrl,
      title: session.pageTitle,
      bodyText,
      controls,
      hasLoginGate: gate.kind === 'login',
      hasCaptchaGate: gate.kind === 'captcha',
    });
    return {
      url: session.page.url() || session.currentUrl,
      title: await session.page.title().catch(() => session.pageTitle),
      archetype,
      elements,
    };
  }

  getTrace(userId: string, platform: PlatformName): AgentTraceEntry[] {
    const session = this.sessions.get(this.sessionKey(userId, platform));
    return session?.trace ? [...session.trace] : [];
  }

  clearTrace(userId: string, platform: PlatformName): void {
    const session = this.sessions.get(this.sessionKey(userId, platform));
    if (session) {
      session.trace = [];
    }
  }

  /**
   * Extracts hiring emails from the currently open Studio page on any platform,
   * or performs a gentle, logged-in LinkedIn hiring-post content search.
   * Stops immediately without bypassing login or CAPTCHA gates.
   */
  async scanOutreachEmails(
    user: AuthUser,
    platform: PlatformName,
    options: {
      mode?: 'current_page' | 'linkedin_posts';
      query?: string;
      maxScrolls?: number;
      excludeEmails?: string[];
    } = {},
  ): Promise<{
    url: string;
    gate: 'none' | 'login' | 'captcha';
    gateReason: string;
    leads: ExtractedOutreachLead[];
    phoneLeads: ExtractedPhoneLead[];
    /** People who look for a job themselves; nothing is written to them. */
    jobSeekerEmails?: string[];
  }> {
    const mode = options.mode === 'linkedin_posts' ? 'linkedin_posts' : 'current_page';
    const isPageCrashError = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /page crashed|target closed|target page, context or browser has been closed|session closed|context closed|browser has been closed/i.test(
        msg,
      );
    };

    const runSingleScan = async (): Promise<{
      url: string;
      gate: 'none' | 'login' | 'captcha';
      gateReason: string;
      leads: ExtractedOutreachLead[];
      phoneLeads: ExtractedPhoneLead[];
      jobSeekerEmails: string[];
    }> => {
      const q = (options.query ?? '').trim() || 'hiring software engineer email';
      const searchUrl = `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(
        q,
      )}&sortBy=%22date_posted%22`;
      const hasLiveViewer = this.getSubscriberCount(this.sessionKey(user.id, platform)) > 0;
      const coldStartUrl = mode === 'linkedin_posts' && !hasLiveViewer ? searchUrl : undefined;
      const pageBefore = this.sessions.get(this.sessionKey(user.id, platform))?.page;
      const session = await this.getActivePage(user, platform, coldStartUrl);
      // A page that was already open may show the posts of an earlier search, so only a new one is used as it is.
      const justOpened = session.page !== pageBefore;
      const useDedicatedTab =
        mode === 'linkedin_posts' && hasLiveViewer && Boolean(session.context);
      let scanPage: Page | null = null;
      let ownsScanPage = false;

      if (useDedicatedTab) {
        scanPage = await session.context!.newPage();
        ownsScanPage = true;
      } else {
        scanPage = session.page;
      }

      if (!scanPage || scanPage.isClosed() || this.crashedPagesSet.has(scanPage)) {
        if (ownsScanPage && scanPage && !scanPage.isClosed()) {
          await scanPage.close().catch(() => undefined);
        }
        throw new Error('Page crashed before scan could start.');
      }

      const routeHandler = async (route: { request: () => { resourceType: () => string }; abort: () => Promise<void>; continue: () => Promise<void> }) => {
        const type = route.request().resourceType();
        if (type === 'image' || type === 'media' || type === 'font') {
          await route.abort().catch(() => undefined);
          return;
        }
        await route.continue().catch(() => undefined);
      };

      try {
        if (mode === 'linkedin_posts') {
          await scanPage.route('**/*', routeHandler).catch(() => undefined);
          const alreadyOnTarget =
            coldStartUrl !== undefined &&
            justOpened &&
            scanPage.url().includes('/search/results/content/') &&
            scanPage.url().includes(encodeURIComponent(q));
          if (!alreadyOnTarget) {
            try {
              await scanPage.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
            } catch (navErr) {
              if (isPageCrashError(navErr) || this.crashedPagesSet.has(scanPage) || scanPage.isClosed()) {
                throw navErr;
              }
            }
          }
          if (this.crashedPagesSet.has(scanPage) || scanPage.isClosed()) {
            throw new Error('Page crashed during navigation.');
          }
          await scanPage.waitForTimeout(1800);
          if (!ownsScanPage) {
            session.currentUrl = scanPage.url() || searchUrl;
          }
        }

        const gate = await detectPortalGate(scanPage);
        if (gate.kind === 'login' || gate.kind === 'captcha') {
          return {
            url: scanPage.url() || session.currentUrl,
            gate: gate.kind,
            gateReason: gate.reason,
            leads: [],
            phoneLeads: [],
            jobSeekerEmails: [],
          };
        }

        if (mode === 'linkedin_posts') {
          const scrolls = Math.max(0, Math.min(5, options.maxScrolls ?? 2));
          for (let i = 0; i < scrolls; i++) {
            try {
              await scanPage.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.85)));
            } catch (scrollErr) {
              if (isPageCrashError(scrollErr) || this.crashedPagesSet.has(scanPage) || scanPage.isClosed()) {
                throw scrollErr;
              }
            }
            await scanPage.waitForTimeout(1300);
          }
          // The email address often stands behind "…more". Links are left alone, so the page stays open.
          const opened = await scanPage
            .evaluate(() => {
              let count = 0;
              for (const el of Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"]'))) {
                if (count >= 40) break;
                if (el.tagName === 'A' || el.closest('a, nav, header')) continue;
                if (/^(?:…|\.{3})?\s*(?:see\s+|show\s+|read\s+)?more$/i.test((el.textContent || '').trim())) {
                  el.click();
                  count += 1;
                }
              }
              return count;
            })
            .catch(() => 0);
          if (opened > 0) await scanPage.waitForTimeout(500);
        }

        let rawPosts: Array<{
          text: string;
          authorName: string;
          url: string;
          mailtoLinks: string[];
          telLinks: string[];
        }> = [];

        try {
          rawPosts = await scanPage.evaluate((isLinkedInFeed) => {
            const collectMailtos = (root: ParentNode): string[] =>
              Array.from(root.querySelectorAll('a[href^="mailto:"]'))
                .map((a) => (a as HTMLAnchorElement).href || '')
                .filter(Boolean);

            const collectTels = (root: ParentNode): string[] =>
              Array.from(root.querySelectorAll('a[href^="tel:"]'))
                .map((a) => (a as HTMLAnchorElement).href || '')
                .filter(Boolean);

            const collectPostUrl = (root: ParentNode): string => {
              const anchor = root.querySelector(
                'a[href*="/feed/update/"], a[href*="/posts/"], a[href*="/jobs/view/"]',
              ) as HTMLAnchorElement | null;
              return anchor?.href || window.location.href;
            };

            const postSelectors = [
              '[data-urn^="urn:li:activity"]',
              '.feed-shared-update-v2',
              'article',
              '[data-test-post-card]',
            ];

            const matchedContainers = isLinkedInFeed
              ? Array.from(document.querySelectorAll(postSelectors.join(', ')))
              : Array.from(document.querySelectorAll(postSelectors.join(', '))).slice(0, 40);

            if (matchedContainers.length > 0) {
              const seenTexts = new Set<string>();
              const items: Array<{
                text: string;
                authorName: string;
                url: string;
                mailtoLinks: string[];
                telLinks: string[];
              }> = [];
              for (const el of matchedContainers.slice(0, 50)) {
                const text = ((el as HTMLElement).innerText || el.textContent || '').trim();
                if (text.length < 15) continue;
                const key = text.slice(0, 140);
                if (seenTexts.has(key)) continue;
                seenTexts.add(key);

                const authorEl = el.querySelector(
                  '.update-components-actor__name, .feed-shared-actor__name, [data-author-name], header strong, h3',
                );
                const authorName = (authorEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
                items.push({
                  text: text.slice(0, 3000),
                  authorName,
                  url: collectPostUrl(el),
                  mailtoLinks: collectMailtos(el),
                  telLinks: collectTels(el),
                });
              }
              if (items.length > 0) return items;
            }

            // The site changes its class names often. Then posts are found by what every post has.
            if (isLinkedInFeed || /(?:^|\.)linkedin\.com$/.test(window.location.hostname)) {
              const emailRe = /[\w.+-]+\s*(?:@|[[({]\s*at\s*[\])}])\s*[\w-]+\s*(?:\.|[[({]\s*dot\s*[\])}])\s*[a-z]{2,}/gi;
              const climb = (start: Element, isTooBig: (box: Element) => boolean): Element => {
                let box = start;
                while (box.parentElement && box.parentElement !== document.body && !isTooBig(box.parentElement)) box = box.parentElement;
                return box;
              };
              const commentButtons = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) =>
                /^(?:add\s+a\s+)?comment\b/i.test((b.textContent || '').trim() || b.getAttribute('aria-label') || ''),
              );
              const byComment = commentButtons.map((b) =>
                climb(b, (box) => commentButtons.filter((other) => box.contains(other)).length > 1),
              );
              const byList = Array.from(document.querySelectorAll('[role="listitem"], [role="article"], main li')).filter(
                (el) => !el.querySelector('[role="listitem"], [role="article"], li'),
              );
              const emailHolders = Array.from(document.querySelectorAll('p, span, a, div, li')).filter(
                (el) => (el.textContent || '').match(emailRe) && !Array.from(el.children).some((child) => (child.textContent || '').match(emailRe)),
              );
              const byEmail = emailHolders.map((el) => {
                const own = new Set(((el as HTMLElement).innerText || '').match(emailRe) ?? []);
                return climb(el, (box) => ((box as HTMLElement).innerText.match(emailRe) ?? []).some((e) => !own.has(e)));
              });
              for (const boxes of [commentButtons.length > 1 ? byComment : [], byList, emailHolders.length > 1 ? byEmail : []]) {
                const posts = Array.from(new Set(boxes))
                  .map((el) => ({ el, text: ((el as HTMLElement).innerText || '').trim() }))
                  .filter((p) => p.text.length >= 15);
                if (!posts.some((p) => p.text.match(emailRe) || p.text.match(/\d{5}\s?\d{5}/))) continue;
                return posts.slice(0, 50).map(({ el, text }) => ({
                  text: text.slice(0, 3000),
                  authorName:
                    text
                      .split('\n')
                      .slice(0, 6)
                      .map((l) => l.trim())
                      .find((l) => /^[A-Z][\p{L}.'-]+(?:\s[A-Z][\p{L}.'-]*){1,3}$/u.test(l) && !/^(?:Feed|Suggested|Promoted|Follow|We|Hiring|Urgent)\b/.test(l)) ?? '',
                  url: collectPostUrl(el),
                  mailtoLinks: collectMailtos(el),
                  telLinks: collectTels(el),
                }));
              }
            }

            // Fallback: whole visible page text + mailto/tel links (works on job boards & ATS pages)
            const pageText = (document.body?.innerText || '').trim().slice(0, 30_000);
            return pageText
              ? [
                  {
                    text: pageText,
                    authorName: '',
                    url: window.location.href,
                    mailtoLinks: collectMailtos(document),
                    telLinks: collectTels(document),
                  },
                ]
              : [];
          }, mode === 'linkedin_posts');
        } catch (evalErr) {
          if (isPageCrashError(evalErr) || this.crashedPagesSet.has(scanPage) || scanPage.isClosed()) {
            throw evalErr;
          }
          rawPosts = [];
        }

        const wholePage = rawPosts.length === 1 && mode === 'linkedin_posts' ? rawPosts[0]! : null;
        if (wholePage) {
          rawPosts = splitTextAroundEmails(wholePage.text).map((text) => ({ ...wholePage, text, mailtoLinks: [], telLinks: [] }));
          if (rawPosts.length === 1) rawPosts = [wholePage];
        }

        const { emailLeads, phoneLeads, jobSeekerEmails } = extractLeadsAndPhoneLeadsFromPosts({
          posts: rawPosts,
          platform,
          sourceType: mode === 'linkedin_posts' ? 'linkedin_post' : 'page_scan',
          excludeEmails: options.excludeEmails,
        });

        return {
          url: scanPage.url() || session.currentUrl,
          gate: 'none',
          gateReason: '',
          leads: emailLeads,
          phoneLeads,
          jobSeekerEmails,
        };
      } finally {
        if (mode === 'linkedin_posts') {
          await scanPage.unroute('**/*', routeHandler).catch(() => undefined);
        }
        if (ownsScanPage && !scanPage.isClosed()) {
          await scanPage.close().catch(() => undefined);
        }
      }
    };

    let lastCrashErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await runSingleScan();
      } catch (err) {
        if (!isPageCrashError(err)) {
          throw err;
        }
        lastCrashErr = err;
        // Recycle the dead browser session so retry starts clean with saved cookies
        await this.closeSession(user.id, platform).catch(() => undefined);
      }
    }
    const detail = lastCrashErr instanceof Error ? lastCrashErr.message : 'Page crashed';
    throw new Error(
      `Browser tab crashed while loading ${platform} (${detail}). This usually happens under low container memory on Railway — try lowering Scroll Depth to 1 in Settings → Targeting & Safety or retry in a moment.`,
    );
  }

  /**
   * Runs the shared job search for non-LinkedIn platforms during automated/manual scans
   * and reads the best job pages for publicly shown application emails and phone numbers. Never opens hidden contact details and never bypasses sign-in or CAPTCHA.
   */
  async searchPlatformJobsForScan(
    user: AuthUser,
    platform: PlatformName,
    options: {
      query: string;
      location?: string;
      maxResults?: number;
      excludeEmails?: string[];
      profile?: CandidateProfile;
      existingApplications?: ExistingApplicationRef[];
      minMatchScore?: number;
      minExpectedInrLpa?: number;
      minExpectedUsdAnnual?: number;
      maxJobAgeDays?: number;
      fallbackRoles?: string[];
    },
  ): Promise<{
    url: string;
    blocked: SearchBlockReason;
    message: string;
    droppedCount: number;
    jobs: RawSearchJob[];
    leads: ExtractedOutreachLead[];
    phoneLeads: ExtractedPhoneLead[];
    /** Set when a job page asked for a human check after the list was already read. */
    humanCheck?: { url: string; reason: string } | null;
  }> {
    const isPageCrashError = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /page crashed|target closed|target page, context or browser has been closed|session closed|context closed|browser has been closed/i.test(
        msg,
      );
    };

    const runOnce = async () => {
      const hasLiveViewer = this.getSubscriberCount(this.sessionKey(user.id, platform)) > 0;
      const adapter = getPlatformAdapter(platform);
      const coldStartUrl =
        !hasLiveViewer && adapter.supportsSearch
          ? adapter.buildSearchUrl(options.query, options.location ?? '')
          : undefined;
      const session = await this.getActivePage(user, platform, coldStartUrl);
      const ownsTab = hasLiveViewer && Boolean(session.context);
      const scanPage = ownsTab ? await session.context!.newPage() : session.page;
      if (!scanPage || scanPage.isClosed() || this.crashedPagesSet.has(scanPage)) {
        if (ownsTab && scanPage && !scanPage.isClosed()) {
          await scanPage.close().catch(() => undefined);
        }
        throw new Error('Page crashed before job search scan could start.');
      }

      try {
        const searchRes = await executeSharedPortalSearch({
          page: scanPage,
          adapter,
          query: options.query,
          location: options.location ?? '',
          maxResults: options.maxResults ?? 15,
          profile: options.profile,
          existingApplications: options.existingApplications,
          minMatchScore: options.minMatchScore,
          minExpectedInrLpa: options.minExpectedInrLpa,
          minExpectedUsdAnnual: options.minExpectedUsdAnnual,
          maxJobAgeDays: options.maxJobAgeDays,
          fallbackRoles: options.fallbackRoles,
        });

        const url = scanPage.url() || session.currentUrl;
        if (searchRes.blocked || searchRes.jobs.length === 0) {
          return {
            url,
            blocked: searchRes.blocked,
            message: searchRes.message,
            droppedCount: searchRes.droppedCount,
            jobs: [],
            leads: [],
            phoneLeads: [],
          };
        }

        const read = await readJobPages({
          page: scanPage,
          platform,
          siteDomain: adapter.domain,
          jobs: searchRes.jobs,
          excludeEmails: options.excludeEmails,
          profile: options.profile,
          existingApplications: options.existingApplications,
          minMatchScore: options.minMatchScore,
          minExpectedInrLpa: options.minExpectedInrLpa,
          minExpectedUsdAnnual: options.minExpectedUsdAnnual,
          maxJobAgeDays: options.maxJobAgeDays,
        });

        return {
          url,
          blocked: null as SearchBlockReason,
          message: searchRes.message,
          droppedCount: searchRes.droppedCount + searchRes.jobs.length - read.jobs.length,
          jobs: read.jobs,
          leads: read.leads,
          phoneLeads: read.phoneLeads,
          humanCheck: read.humanCheck,
        };
      } finally {
        if (ownsTab && !scanPage.isClosed()) {
          await scanPage.close().catch(() => undefined);
        }
      }
    };

    let lastCrashErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await runOnce();
      } catch (err) {
        if (!isPageCrashError(err)) throw err;
        lastCrashErr = err;
        await this.closeSession(user.id, platform).catch(() => undefined);
      }
    }
    const detail = lastCrashErr instanceof Error ? lastCrashErr.message : 'Page crashed';
    throw new Error(`Browser tab crashed while searching ${platform} (${detail}).`);
  }

  subscribe(
    userId: string,
    platform: PlatformName,
    listener: (event: AgentStreamEvent) => void,
  ): () => void {
    const key = this.sessionKey(userId, platform);
    const emitter = this.getChannelEmitter(key);
    const nextCount = this.getSubscriberCount(key) + 1;
    this.channelSubscriberCounts.set(key, nextCount);

    const session = this.sessions.get(key);
    if (session) {
      this.clearIdleTimer(session);
      session.subscriberCount = nextCount;
    }

    emitter.on('event', listener);
    let activeListener = true;
    return () => {
      if (!activeListener) return;
      activeListener = false;
      emitter.off('event', listener);
      const remaining = Math.max(0, this.getSubscriberCount(key) - 1);
      if (remaining === 0) {
        this.channelSubscriberCounts.delete(key);
      } else {
        this.channelSubscriberCounts.set(key, remaining);
      }
      const active = this.sessions.get(key);
      if (active) {
        active.subscriberCount = remaining;
        if (remaining === 0) {
          this.scheduleIdleCleanup(active);
        }
      }
    };
  }

  private async getActivePage(
    user: AuthUser,
    platform: PlatformName,
    initialUrl?: string,
  ): Promise<ManagedSession> {
    const key = this.sessionKey(user.id, platform);
    const existing = this.sessions.get(key);
    const isDead =
      !existing ||
      !existing.page ||
      existing.page.isClosed() ||
      this.crashedPagesSet.has(existing.page);
    if (isDead) {
      if (existing?.page && this.crashedPagesSet.has(existing.page)) {
        await this.closeSession(user.id, platform).catch(() => undefined);
      }
      await this.ensureSession(user, platform, initialUrl);
    }
    return this.sessions.get(key)!;
  }

  async forwardMouse(
    user: AuthUser,
    platform: PlatformName,
    payload: { action: 'move' | 'click' | 'dblclick' | 'down' | 'up'; x: number; y: number; button?: 'left' | 'right' },
  ): Promise<void> {
    const session = this.sessions.get(this.sessionKey(user.id, platform));
    if (!session?.page || session.page.isClosed()) return;
    const x = Math.max(0, Math.min(VIEWPORT_WIDTH - 1, Math.round(payload.x)));
    const y = Math.max(0, Math.min(VIEWPORT_HEIGHT - 1, Math.round(payload.y)));
    const button = payload.button ?? 'left';

    if (payload.action === 'move') {
      await this.enqueuePointerInput(session, { kind: 'move', x, y, deltaX: 0, deltaY: 0 });
      return;
    }
    await this.enqueueInput(session, async () => {
      if (!session.page || session.page.isClosed()) return;
      session.lastWheelPoint = null;
      if (payload.action === 'down') {
        await session.page.mouse.move(x, y);
        await session.page.mouse.down({ button });
      } else if (payload.action === 'up') {
        await session.page.mouse.up({ button });
        this.scheduleFallbackFrame(session, 140);
      } else if (payload.action === 'dblclick') {
        await session.page.mouse.dblclick(x, y, { button });
        this.scheduleFallbackFrame(session, 140);
      } else {
        await session.page.mouse.click(x, y, { button });
        this.scheduleFallbackFrame(session, 140);
      }
    });
  }

  async forwardWheel(
    user: AuthUser,
    platform: PlatformName,
    payload: { deltaX: number; deltaY: number; x?: number; y?: number },
  ): Promise<void> {
    const session = this.sessions.get(this.sessionKey(user.id, platform));
    if (!session?.page || session.page.isClosed()) return;
    const hasPoint = typeof payload.x === 'number' && typeof payload.y === 'number';
    await this.enqueuePointerInput(session, {
      kind: 'wheel',
      x: hasPoint ? Math.max(0, Math.min(VIEWPORT_WIDTH - 1, payload.x!)) : undefined,
      y: hasPoint ? Math.max(0, Math.min(VIEWPORT_HEIGHT - 1, payload.y!)) : undefined,
      deltaX: payload.deltaX,
      deltaY: payload.deltaY,
    });
  }

  async forwardKey(
    user: AuthUser,
    platform: PlatformName,
    payload: { action: 'press' | 'type'; key?: string; text?: string },
  ): Promise<void> {
    const session = this.sessions.get(this.sessionKey(user.id, platform));
    if (!session?.page || session.page.isClosed()) return;
    await this.enqueueInput(session, async () => {
      if (!session.page || session.page.isClosed()) return;
      if (payload.action === 'type' && payload.text) {
        await session.page.keyboard.insertText(payload.text);
      } else if (payload.key) {
        await session.page.keyboard.press(payload.key);
      }
      this.scheduleFallbackFrame(session, 140);
    });
  }

  async navigate(
    user: AuthUser,
    platform: PlatformName,
    rawUrl: string,
  ): Promise<AgentSessionSnapshot> {
    const session = await this.getActivePage(user, platform);
    const normalized = normalizeTargetUrl(rawUrl);
    if (!normalized || !session.page) {
      throw new Error('Invalid URL provided.');
    }

    session.status = 'working';
    session.pauseReason = null;
    session.pauseMessage = null;
    this.emitState(session);

    try {
      if (session.currentUrl && session.currentUrl !== 'about:blank') {
        session.historyBackStack.push(session.currentUrl);
        session.historyForwardStack = [];
      }
      await session.page.goto(normalized, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await session.page.waitForTimeout(350);
      session.currentUrl = session.page.url();
      session.pageTitle = await session.page.title();
      await this.captureFallbackFrame(session);
      await this.evaluateGateAfterAction(session);
    } catch (err) {
      session.status = 'ready';
      this.pushMessage(session, {
        role: 'system',
        kind: 'text',
        text: `Could not load ${normalized}: ${err instanceof Error ? err.message : 'navigation error'}`,
      });
    }

    return this.toSnapshot(session, true);
  }

  async historyAction(
    user: AuthUser,
    platform: PlatformName,
    dir: 'back' | 'forward' | 'reload',
  ): Promise<AgentSessionSnapshot> {
    const session = await this.getActivePage(user, platform);
    const page = session.page;
    if (!page) return this.toSnapshot(session, true);

    try {
      if (dir === 'back') {
        const res = await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => null);
        if (!res && session.historyBackStack.length > 0) {
          const prev = session.historyBackStack.pop()!;
          session.historyForwardStack.push(session.currentUrl);
          await page.goto(prev, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        }
      } else if (dir === 'forward') {
        await page.goForward({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => null);
      } else {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 25_000 });
      }
      await page.waitForTimeout(300);
      session.currentUrl = page.url();
      session.pageTitle = await page.title().catch(() => session.pageTitle);
      await this.captureFallbackFrame(session);
      await this.evaluateGateAfterAction(session);
    } catch {
      // ignore transient navigation error
    }

    return this.toSnapshot(session, true);
  }

  private async persistContextStorageState(
    user: AuthUser,
    platform: PlatformName,
    context: BrowserContext,
    markSelected = false,
  ): Promise<void> {
    const state = (await context.storageState()) as PortalStorageState;
    await this.store.savePortalSessionState(user, platform, state);
    if (markSelected) {
      await this.store.upsertPlatformConnection(user, platform, {
        isSelected: true,
        sessionSaved: true,
        lastUsedAt: nowIso(),
      });
    }
  }

  async saveSession(user: AuthUser, platform: PlatformName): Promise<AgentSessionSnapshot> {
    const session = await this.getActivePage(user, platform);
    if (!session.context) return this.toSnapshot(session, true);

    await this.persistContextStorageState(user, platform, session.context, true);

    session.sessionSaved = true;
    this.updatePlanStep(session, 'login', 'done', 'Cookies & session saved');
    if (session.pauseReason === 'login') {
      session.pauseReason = null;
      session.pauseMessage = null;
      session.status = 'ready';
    }
    this.pushMessage(session, {
      role: 'agent',
      kind: 'action',
      text: `Saved your ${getPlatformAdapter(platform).name} login cookies${this.store.mode === 'local' ? ' locally' : ' to database'}. Tell me "Search jobs" or "Fill this form" whenever you're ready!`,
    });
    this.emitState(session);
    return this.toSnapshot(session, true);
  }

  async importSessionCookies(
    user: AuthUser,
    platform: PlatformName,
    rawCookies: string,
  ): Promise<{ snapshot: AgentSessionSnapshot; importedCount: number }> {
    const adapter = getPlatformAdapter(platform);
    const parsed = parseAndNormalizeImportedCookies(rawCookies, adapter.domain);
    const prevState = await this.store.loadPortalSessionState(user, platform);
    const mergedMap = new Map<string, Record<string, unknown>>();
    for (const c of prevState?.cookies ?? []) {
      const k = `${String(c.name ?? '')}::${String(c.domain ?? '')}`;
      if (k !== '::') mergedMap.set(k, c);
    }
    for (const c of parsed.cookies) {
      const k = `${String(c.name ?? '')}::${String(c.domain ?? '')}`;
      if (k !== '::') mergedMap.set(k, c);
    }
    const mergedState: PortalStorageState = {
      cookies: Array.from(mergedMap.values()),
      origins: parsed.origins ?? prevState?.origins,
    };

    await this.store.savePortalSessionState(user, platform, mergedState);
    await this.store.upsertPlatformConnection(user, platform, {
      isSelected: true,
      sessionSaved: true,
      lastUsedAt: nowIso(),
    });

    const key = this.sessionKey(user.id, platform);
    const hadExisting = this.sessions.has(key);
    const session = await this.ensureSession(user, platform, hadExisting ? undefined : adapter.baseUrl, {
      waitForLoad: false,
    });
    const active = this.sessions.get(key);
    if (active?.context) {
      if (hadExisting) {
        await active.context.addCookies(parsed.cookies as never).catch(() => undefined);
        if (active.page && !active.page.isClosed()) {
          await active.page.goto(adapter.baseUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => undefined);
          active.currentUrl = active.page.url() || adapter.baseUrl;
          active.pageTitle = await active.page.title().catch(() => adapter.name);
          await this.captureFallbackFrame(active);
          await this.evaluateGateAfterAction(active);
        }
      }
      active.sessionSaved = true;
      if (!active.pauseReason) {
        active.status = 'ready';
      }
      this.updatePlanStep(active, 'login', 'done', 'Synced from Chrome cookies');
      this.pushMessage(active, {
        role: 'agent',
        kind: 'action',
        text: `Imported ${parsed.cookies.length} cookie(s) for ${adapter.name} and saved to ${this.store.mode === 'local' ? 'disk' : 'database'}. Ready to search or apply!`,
      });
      this.emitState(active);
      return { snapshot: this.toSnapshot(active, true), importedCount: parsed.cookies.length };
    }
    return { snapshot: session, importedCount: parsed.cookies.length };
  }

  async restartSession(user: AuthUser, platform: PlatformName): Promise<AgentSessionSnapshot> {
    const prev = this.sessions.get(this.sessionKey(user.id, platform));
    const prevUrl =
      prev?.currentUrl && /^https?:\/\//i.test(prev.currentUrl) ? prev.currentUrl : undefined;
    await this.closeSession(user.id, platform);
    return this.ensureSession(user, platform, prevUrl, { waitForLoad: false });
  }

  async popoutExternalWindow(
    user: AuthUser,
    platform: PlatformName,
  ): Promise<{ opened: boolean; cloudHeadless?: boolean; url: string; message: string }> {
    const session = await this.getActivePage(user, platform);
    const targetUrl = session.currentUrl || getPlatformAdapter(platform).loginUrl;
    if (!hasDesktopDisplay()) {
      return {
        opened: false,
        cloudHeadless: true,
        url: targetUrl,
        message:
          'Cloud mode runs Chromium inside the live Studio viewport on the left so your portal cookies stay saved in your database. Desktop pop-out windows only launch when running locally.',
      };
    }
    if (session.context) {
      await this.persistContextStorageState(user, platform, session.context, false).catch(() => undefined);
    }
    const savedState = await this.store.loadPortalSessionState(user, platform);
    const browser = await chromium.launch({
      headless: false,
      channel: env.BROWSER_CHANNEL || 'chrome',
    });
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 820 },
      ...(savedState ? { storageState: savedState as never } : {}),
    });
    const persistExternalState = async () => {
      try {
        await this.persistContextStorageState(user, platform, ctx, true);
      } catch {
        // ignore if external browser already closed
      }
    };
    const externalPage = await ctx.newPage();
    externalPage.on('load', () => {
      if (!isStrictAuthUrl(externalPage.url())) {
        void persistExternalState();
      }
    });
    browser.on('disconnected', () => {
      void persistExternalState();
    });
    await externalPage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);

    return {
      opened: true,
      url: targetUrl,
      message: 'Popped out desktop Chrome window with your current session.',
    };
  }

  async updateRequirements(
    user: AuthUser,
    platform: PlatformName,
    patch: Partial<AgentRequirements>,
  ): Promise<AgentSessionSnapshot> {
    const session = await this.getActivePage(user, platform);
    session.requirements = {
      ...session.requirements,
      ...patch,
      pauseOnCaptcha: true, // Enforced: never bypass CAPTCHAs
    };
    this.emitState(session);
    return this.toSnapshot(session, false);
  }

  async continueAfterGate(user: AuthUser, platform: PlatformName): Promise<AgentSessionSnapshot> {
    const session = await this.getActivePage(user, platform);
    if (!session.page) return this.toSnapshot(session, true);

    const previousReason = session.pauseReason;

    if (previousReason === 'review' && (session.builtIn?.waiting === 'yes' || this.waitsForSave(session))) {
      // "Continue" also belongs to older messages in the chat, so it is no yes to saving.
      this.pushMessage(session, { role: 'agent', kind: 'text', text: 'Shall I save the changes to your profile? Please say "yes" or "no".' });
      return this.toSnapshot(session, true);
    }

    if (previousReason === 'captcha') {
      let gate: Awaited<ReturnType<typeof detectPortalGate>>;
      try {
        gate = await withTimeout(detectPortalGate(session.page), 4000);
      } catch {
        this.pushMessage(session, {
          role: 'agent',
          kind: 'gate',
          text: 'The left browser page is still loading or unresponsive. Wait a moment for it to finish loading, then click Continue again.',
        });
        return this.toSnapshot(session, true);
      }
      const cleared = await withTimeout(checkManualCaptchaCleared(session.page, session.currentUrl), 2000).catch(() => false);
      if (gate.kind === 'captcha' && !cleared) {
        this.pushMessage(session, {
          role: 'agent',
          kind: 'gate',
          text: `The verification challenge (${gate.captchaType}) is still visible on the left screen. Please finish solving it there first, then click Continue.`,
        });
        return this.toSnapshot(session, true);
      }
      this.updatePlanStep(session, 'review', 'done', 'Human verification completed');
      if (await this.onHumanCheckDone?.(user, platform).catch(() => false)) {
        this.pushMessage(session, {
          role: 'agent',
          kind: 'text',
          text: `Thank you. I am searching ${getPlatformAdapter(platform).name} again now. The jobs will be on your queue page.`,
        });
      }
      await clearSiteBackoff(this.store, user.id, platform).catch(() => undefined);
    }

    if (previousReason === 'login') {
      await withTimeout(this.saveSession(user, platform), 4000).catch(() => undefined);
      await clearSiteBackoff(this.store, user.id, platform).catch(() => undefined);
    }

    if ((previousReason === 'login' || previousReason === 'captcha') && session.builtIn?.waiting === 'gate') {
      const { task, said, next } = session.builtIn;
      session.builtIn = undefined;
      if (await this.evaluateGateAfterAction(session)) {
        session.builtIn = { waiting: 'gate', task, said, next };
        return this.toSnapshot(session, true);
      }
      if (task) await this.runBuiltInTask(session, task, said, next);
      return this.toSnapshot(session, true);
    }

    if (previousReason === 'review' || previousReason === 'captcha') {
      await this.learnFromPendingQuestions(session);
    }

    const queued = this.activeQueueRecord(session);
    const waitsForAnswer = session.claude?.waiting === 'question';
    if (queued && (waitsForAnswer || previousReason === 'captcha' || previousReason === 'login')) {
      // The same job goes on from the page it is on; it was only waiting for the user.
      this.resumeQueueJob(session, queued, this.describeContinue(previousReason, waitsForAnswer));
      return this.toSnapshot(session, true);
    }

    if (session.batchQueue && !session.abortWork) {
      const activeId = session.batchQueue.activeJobId;
      let currentLiveUrl = session.currentUrl;
      try {
        currentLiveUrl = session.page.url() || session.currentUrl;
      } catch {
        currentLiveUrl = session.currentUrl;
      }
      if (previousReason === 'review') {
        let gateOnResume: Awaited<ReturnType<typeof detectPortalGate>>;
        try {
          gateOnResume = await withTimeout(detectPortalGate(session.page), 4000);
        } catch {
          this.pushMessage(session, {
            role: 'agent',
            kind: 'gate',
            text: 'Did not mark this job as applied because the page is still loading or unresponsive. Wait a moment or click Skip Job.',
          });
          this.emitState(session);
          return this.toSnapshot(session, true);
        }
        const stuckOnLogin = gateOnResume.kind === 'login' || isStrictAuthUrl(currentLiveUrl);
        if (stuckOnLogin) {
          session.status = 'waiting_login';
          session.pauseReason = 'login';
          session.pauseMessage = `Still on a sign-in page — log in to ${getPlatformAdapter(platform).name} on the left first, then click Save Session.`;
          this.pushMessage(session, {
            role: 'agent',
            kind: 'gate',
            text: `Did not mark this job as applied because the left browser is still on a sign-in page (${currentLiveUrl}). Sign in or click "Sync Chrome Session" first.`,
          });
          this.emitState(session);
          return this.toSnapshot(session, true);
        }
        if (gateOnResume.kind === 'captcha') {
          session.status = 'waiting_captcha';
          session.pauseReason = 'captcha';
          session.pauseMessage = isAccessDeniedGateReason(gateOnResume.reason)
            ? gateOnResume.reason
            : `${gateOnResume.reason} Solve it directly inside the left browser pane, then click Continue.`;
          this.pushMessage(session, {
            role: 'agent',
            kind: 'gate',
            text: isAccessDeniedGateReason(gateOnResume.reason)
              ? `Did not mark this job as applied because ${getPlatformAdapter(platform).name} returned Access Denied (${currentLiveUrl}). Skip this job or open the external URL directly.`
              : `Did not mark this job as applied because a verification check is still visible (${currentLiveUrl}). Complete it manually first.`,
          });
          this.emitState(session);
          return this.toSnapshot(session, true);
        }
      }
      if (previousReason === 'review' && activeId) {
        const pageBodyText =
          session.page && !session.page.isClosed()
            ? await session.page.evaluate(() => document.body?.innerText ?? '').catch(() => '')
            : '';
        const confirmedApplied = hasApplicationConfirmationText(pageBodyText);
        const nextStatus = confirmedApplied ? 'applied' : 'needs_confirmation';
        const detail = confirmedApplied
          ? 'Confirmed on page as submitted'
          : 'Awaiting explicit confirmation of submission';
        const activeRec = session.parallelWorkers?.get(activeId);
        if (activeRec) {
          activeRec.status = nextStatus;
          activeRec.detail = detail;
          activeRec.outcome = nextStatus;
          activeRec.settled = true;
        }
        await this.store
          .updateJob(session.user, activeId, {
            status: nextStatus,
            notes: confirmedApplied
              ? 'Confirmed submitted on page via Live Agent Studio.'
              : 'Continued from review without on-page confirmation — please confirm whether submitted.',
          })
          .catch(() => undefined);
        void this.saveSession(user, platform).catch(() => undefined);
        session.batchQueue.pendingJobIds = session.batchQueue.pendingJobIds.filter((id) => id !== activeId);
        session.batchQueue.completed += 1;
        session.batchQueue.activeJobId = session.batchQueue.pendingJobIds[0] ?? null;
        session.batchQueue.activeJobTitle = null;
        session.queueNavigatedJobId = null;
      } else if (previousReason === 'login' && isAuthOrAccountSettingsUrl(session.page.url() || session.currentUrl)) {
        session.queueNavigatedJobId = null;
      }

      session.pauseReason = null;
      session.pauseMessage = null;
      this.publishParallelWorkerList(session);

      if (session.batchQueue.pendingJobIds.length > 0) {
        session.status = 'working';
        const epoch = session.queueRunEpoch;
        this.pushMessage(session, {
          role: 'agent',
          kind: 'action',
          text:
            previousReason === 'review'
              ? `Marked previous job applied! Advancing to the next job (${session.batchQueue.completed + 1}/${session.batchQueue.total})…`
              : 'Verification cleared! Resuming parallel job application…',
        });
        this.emitCursor(session);
        this.emitState(session);
        void this.advanceOrResumeBatchQueue(session, epoch).catch((err) => {
          console.error('[ApplyPilot advanceOrResumeBatchQueue]', err);
          if (session.queueRunEpoch === epoch) {
            session.status = 'ready';
            this.emitState(session);
          }
        });
        return this.toSnapshot(session, true);
      }

      const completedTotal = session.batchQueue.completed;
      await this.cleanupParallelWorkers(session, false);
      session.batchQueue = null;
      session.status = 'ready';
      session.cursor = {
        ...session.cursor,
        visible: false,
        mode: 'idle',
        label: `Completed ${completedTotal} queued job(s)`,
        highlightBox: null,
      };
      this.updatePlanStep(session, 'review', 'done', `Completed ${completedTotal} queued application(s)`);
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Batch queue complete — finished ${completedTotal} ${getPlatformAdapter(platform).name} application(s) cleanly.`,
      });
      this.emitCursor(session);
      this.emitState(session);
      return this.toSnapshot(session, true);
    }

    if (session.claude?.waiting) {
      const cfg = await this.store.getDecryptedAgentConfig(user.id);
      if (this.usesClaude(cfg)) {
        this.startClaudeChat(session, cfg, this.describeContinue(previousReason, waitsForAnswer));
        return this.toSnapshot(session, true);
      }
    }

    session.pauseReason = null;
    session.pauseMessage = null;
    session.status = 'ready';
    session.cursor = {
      ...session.cursor,
      mode: 'idle',
      label: 'Resumed & Ready',
      highlightBox: null,
    };
    this.pushMessage(session, {
      role: 'agent',
      kind: 'action',
      text: 'Verification cleared! Ready for your next command (e.g. "Fill form" or "Search jobs").',
    });
    this.emitCursor(session);
    this.emitState(session);

    const learned = await this.learnFromPendingQuestions(session);
    if (previousReason === 'captcha' && !(await this.evaluateGateAfterAction(session))) {
      const controls = await this.inspectControls(session.page);
      if (hasRealApplicationForm(controls) || this.findNextStepControl(controls)) {
        await this.runFillForm(session);
        if (!session.pauseReason && !session.abortWork) {
          await this.pauseOnSubmitIfReady(session);
        }
      }
    } else if (previousReason === 'review' && learned.length > 0 && !session.batchQueue) {
      const controls = await this.inspectControls(session.page);
      const nextBtn = !this.findSubmitControl(controls) ? this.findNextStepControl(controls) : undefined;
      if (nextBtn) {
        await this.runFillForm(session);
        if (!session.pauseReason && !session.abortWork) {
          await this.pauseOnSubmitIfReady(session);
        }
      }
    }
    return this.toSnapshot(session, true);
  }

  async skipQueuedJob(user: AuthUser, platform: PlatformName): Promise<AgentSessionSnapshot> {
    const session = await this.getActivePage(user, platform);
    if (!session.batchQueue) {
      return this.toSnapshot(session, false);
    }
    const activeId = session.batchQueue.activeJobId;
    if (activeId) {
      const activeRec = session.parallelWorkers?.get(activeId);
      if (activeRec) {
        activeRec.status = 'skipped';
        activeRec.detail = 'Skipped by user';
        activeRec.outcome = 'aborted';
        activeRec.settled = true;
      }
      await this.store
        .updateJob(session.user, activeId, {
          status: 'skipped',
          notes: 'Skipped by user from Live Agent Studio queue.',
        })
        .catch(() => undefined);
      session.batchQueue.pendingJobIds = session.batchQueue.pendingJobIds.filter((id) => id !== activeId);
      session.batchQueue.completed += 1;
    }

    session.pauseReason = null;
    session.pauseMessage = null;
    session.queueNavigatedJobId = null;
    this.publishParallelWorkerList(session);

    if (session.batchQueue.pendingJobIds.length > 0) {
      session.batchQueue.activeJobId = session.batchQueue.pendingJobIds[0] ?? null;
      session.batchQueue.activeJobTitle = null;
      session.status = 'working';
      const epoch = session.queueRunEpoch;
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Skipped opening. Moving to next queued job (${session.batchQueue.completed + 1}/${session.batchQueue.total})…`,
      });
      this.emitState(session);
      void this.advanceOrResumeBatchQueue(session, epoch).catch((err) => {
        console.error('[ApplyPilot advanceOrResumeBatchQueue]', err);
        if (session.queueRunEpoch === epoch) {
          session.status = 'ready';
          this.emitState(session);
        }
      });
    } else {
      await this.cleanupParallelWorkers(session, false);
      session.batchQueue = null;
      session.status = 'ready';
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: 'Skipped final queued opening. Batch queue complete.',
      });
      this.emitState(session);
    }
    return this.toSnapshot(session, true);
  }

  async focusQueuedJob(
    user: AuthUser,
    platform: PlatformName,
    jobId: string,
  ): Promise<AgentSessionSnapshot> {
    const session = await this.getActivePage(user, platform);
    const rec = session.parallelWorkers?.get(jobId);
    if (!session.batchQueue || !rec) {
      return this.toSnapshot(session, false);
    }
    this.snapshotActiveJobIntoWorker(session);
    if (!rec.settled && rec.promise) {
      if (session.batchQueue) {
        session.batchQueue.activeJobId = rec.job.id;
        session.batchQueue.activeJobTitle = rec.job.title;
      }
      session.pauseReason = null;
      session.pauseMessage = null;
      session.status = 'working';
      void this.attachWorkerPageOnly(session, rec.workerSession.page);
      this.publishParallelWorkerList(session);
      this.emitState(session);
      return this.toSnapshot(session, true);
    }
    await this.switchViewportToWorker(session, rec);
    return this.toSnapshot(session, true);
  }

  async stopAgentWork(user: AuthUser, platform: PlatformName): Promise<AgentSessionSnapshot> {
    const session = await this.getActivePage(user, platform);
    session.abortWork = true;
    session.builtIn = undefined;
    session.queueRunEpoch += 1;
    this.stopClaude(session);
    session.saveAsk = undefined;
    for (const site of session.claude?.sites.keys() ?? []) {
      const other = this.sessions.get(this.sessionKey(user.id, site));
      if (other?.claude?.delegated && this.isClaudeWorking(other)) await this.stopAgentWork(user, site);
    }
    if (session.parallelWorkers) {
      for (const rec of session.parallelWorkers.values()) {
        rec.workerSession.abortWork = true;
        this.stopClaude(rec.workerSession);
      }
    }
    if (session.batchQueue?.activeJobId) {
      await this.store
        .updateJob(session.user, session.batchQueue.activeJobId, {
          status: 'queued',
          notes: 'Stopped by user before completion.',
        })
        .catch(() => undefined);
    }
    await this.cleanupParallelWorkers(session, false);
    session.batchQueue = null;
    session.queueNavigatedJobId = null;
    if (session.pauseReason === 'review') {
      // The form stays open in the browser, but a stopped run no longer waits for the user.
      session.pauseReason = null;
      session.pauseMessage = null;
    }
    session.status = session.pauseReason ? session.status : 'ready';
    session.cursor = {
      ...session.cursor,
      visible: false,
      clicking: false,
      mode: 'idle',
      label: 'Paused by user',
      highlightBox: null,
    };
    this.pushMessage(session, {
      role: 'system',
      kind: 'text',
      text: 'Stopped the active agent step. Control stays with you in the left viewport.',
    });
    this.emitCursor(session);
    this.emitState(session);
    return this.toSnapshot(session, false);
  }

  /** Append a command status/report message into an already-open session without starting a browser. */
  pushCommandMessage(userId: string, platform: PlatformName, text: string): void {
    const existing = this.sessions.get(this.sessionKey(userId, platform));
    if (!existing) return;
    this.pushMessage(existing, { role: 'agent', kind: 'action', text });
  }

  private buildCommandOnlySnapshot(
    platform: PlatformName,
    userText: string,
    replyText: string,
  ): AgentSessionSnapshot {
    const adapter = getPlatformAdapter(platform);
    const now = nowIso();
    return {
      platform,
      platformName: adapter.name,
      domain: adapter.domain,
      activeProvider: 'builtin',
      activeModel: 'commands',
      status: 'idle',
      currentUrl: '',
      pageTitle: '',
      canGoBack: false,
      canGoForward: false,
      sessionSaved: false,
      pauseReason: null,
      pauseMessage: null,
      cursor: {
        visible: false,
        x: 0,
        y: 0,
        clicking: false,
        mode: 'idle',
        label: '',
        highlightBox: null,
      },
      requirements: {
        targetRole: '',
        location: '',
        minSalary: '',
        noticePeriod: '',
        workMode: 'any',
        autoFillProfile: true,
        pauseOnCaptcha: true,
        pauseBeforeSubmit: true,
        maxJobsPerBatch: 5,
        customNotes: '',
      },
      plan: [],
      messages: [
        { id: uid('msg'), timestamp: now, role: 'user', kind: 'text', text: userText },
        { id: uid('msg'), timestamp: now, role: 'agent', kind: 'action', text: replyText },
      ],
      lastControlsCount: 0,
      extractedCount: 0,
      batchQueue: null,
      latestFrame: null,
    };
  }

  async handleChat(user: AuthUser, platform: PlatformName, rawMessage: string): Promise<AgentSessionSnapshot> {
    const trimmed = rawMessage.trim();
    if (trimmed.startsWith('/') && this.onCrewCommand) {
      const reply = await this.onCrewCommand(user, platform, trimmed);
      if (reply !== null) {
        const existing = this.sessions.get(this.sessionKey(user.id, platform));
        if (existing) {
          this.pushMessage(existing, { role: 'user', kind: 'text', text: trimmed });
          this.pushMessage(existing, { role: 'agent', kind: 'action', text: reply });
          return this.toSnapshot(existing, false);
        }
        return this.buildCommandOnlySnapshot(platform, trimmed, reply);
      }
    }
    const steps = splitSteps(rawMessage);
    let snapshot = await this.answerChat(user, platform, trimmed, steps);
    const session = this.sessions.get(this.sessionKey(user.id, platform));
    // Every message gets an answer, also when a step ended without a word.
    if (session && !this.isClaudeWorking(session) && session.messages.at(-1)?.role === 'user') {
      this.pushMessage(session, { role: 'agent', kind: 'text', text: await this.describeOpenPage(session) });
      snapshot = this.toSnapshot(session, true);
    }
    return snapshot;
  }

  private async answerChat(
    user: AuthUser,
    platform: PlatformName,
    message: string,
    steps: string[],
    /** A later part of a message that is already in the chat. */
    isLaterStep = false,
  ): Promise<AgentSessionSnapshot> {
    if (!message) {
      return this.toSnapshot(await this.getActivePage(user, platform), false);
    }

    const session = await this.getActivePage(user, platform);
    if (this.isClaudeWorking(session)) {
      // The agent reads this with its next step, so the user can correct it without stopping it.
      this.pushMessage(session, { role: 'user', kind: 'text', text: message });
      if (/^(?:please\s+)?(?:stop|cancel)(?:\s+(?:now|it|please))?[.!\s]*$/i.test(message)) {
        return this.stopAgentWork(user, platform);
      }
      this.keepSubmitPauseIfAsked(session, message);
      session.claude!.inbox.push(message);
      return this.toSnapshot(session, false);
    }
    session.abortWork = false;
    if (!isLaterStep) this.pushMessage(session, { role: 'user', kind: 'text', text: message });

    const trainingCmd = parseChatTrainingRule(message);
    if (trainingCmd) {
      const savedRule = await this.store.upsertTrainedAnswer(user.id, {
        questionPattern: trainingCmd.questionPattern,
        answer: trainingCmd.answer,
        category: 'chat',
        matchMode: 'contains',
      });
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Trained! Whenever a form asks "${savedRule.questionPattern}", I will answer "${savedRule.answer}".`,
      });
      this.emitState(session);
      return this.toSnapshot(session, false);
    }

    const queuedJob = this.activeQueueRecord(session);
    if (this.waitsForSave(session)) {
      const yes = SAVE_YES_RE.test(message) && !/\b(?:not|don'?t|but|except|only)\b/i.test(message);
      session.saveAsk = yes ? { ...session.saveAsk!, approved: true } : undefined;
      session.pauseReason = null;
      session.pauseMessage = null;
      session.status = 'ready';
      session.filledReview = undefined;
      const cfg = await this.store.getDecryptedAgentConfig(user.id);
      if (this.usesClaude(cfg)) {
        const told = yes
          ? 'The user looked at the changes and said yes. Press the same save button again now, without changing any field.'
          : SAVE_NO_RE.test(message)
            ? `The user does not want these changes saved. They wrote: "${message}". Save nothing here.`
            : `Nothing was saved, because the user wants something else first: ${message}`;
        if (session.claude) session.claude.replies = [];
        if (queuedJob) this.resumeQueueJob(session, queuedJob, told);
        else this.startClaudeChat(session, cfg, told);
        return this.toSnapshot(session, true);
      }
    }
    const isAnswer = session.claude?.waiting === 'question';
    if ((isAnswer || queuedJob) && classifyAgentIntent(message).kind !== 'continue') {
      const cfg = await this.store.getDecryptedAgentConfig(user.id);
      if (this.usesClaude(cfg)) {
        this.keepSubmitPauseIfAsked(session, message);
        // Only the newest answer counts: a "yes" to one question is no "yes" to a later one.
        if (session.claude) session.claude.replies = isAnswer ? [message] : [];
        if (queuedJob) {
          session.claude?.said.push(message);
          this.resumeQueueJob(session, queuedJob, message);
        } else {
          this.startClaudeChat(session, cfg, message);
        }
        return this.toSnapshot(session, true);
      }
    }

    if (session.builtIn?.waiting === 'yes') {
      const yes = /^(?:yes|yeah|yep|ok(?:ay)?|sure|go\s*ahead|do\s+it|save|continue|proceed|haan?|update\s+all|replace|overwrite)\b/i.test(message);
      if (yes && !/\b(?:not|don'?t|but)\b/i.test(message)) {
        const all = /\b(?:all|everything|replace|overwrite)\b/i.test(message);
        await this.saveApprovedProfile(session, all || (session.builtIn.updateAll ?? false));
        return this.toSnapshot(session, true);
      }
      session.builtIn = undefined;
      session.pauseReason = null;
      session.pauseMessage = null;
      session.status = 'ready';
      session.filledReview = undefined;
      this.showJobSteps(session);
      if (/^(?:no|nope|cancel|stop|don'?t|leave|not\s+now|nahi)\b/i.test(message)) {
        this.pushMessage(session, { role: 'agent', kind: 'text', text: 'Okay. I saved nothing on the site.' });
        return this.toSnapshot(session, false);
      }
    } else if (session.builtIn && !/^(?:continue|resume|done|logged\s*in|verified|solved)\b/i.test(message)) {
      session.builtIn = undefined;
    }

    const { updated, changedKeys } = parseRequirementsFromMessage(message, session.requirements);
    session.requirements = updated;
    if (changedKeys.length > 0) {
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Updated requirements: ${changedKeys
          .map((k) => `${k}: ${String(updated[k as keyof AgentRequirements])}`)
          .join(' • ')}`,
      });
    }

    const intent = classifyAgentIntent(message, changedKeys);

    if (intent.kind === 'continue') {
      // "Go on" without anything to wait for means: go on with the task.
      if (session.claude && !session.claude.waiting && !session.pauseReason) {
        const cfg = await this.store.getDecryptedAgentConfig(user.id);
        if (this.usesClaude(cfg)) {
          this.startClaudeChat(session, cfg, message);
          return this.toSnapshot(session, true);
        }
      }
      return this.continueAfterGate(user, platform);
    }
    if (intent.kind === 'save_session') {
      return this.saveSession(user, platform);
    }

    // If user selected a BYOK AI Agent provider (Claude, Antigravity/Gemini, Cursor, OpenAI, Custom)
    const agentCfg = await this.store.getDecryptedAgentConfig(user.id);
    session.activeProvider = agentCfg.provider;
    session.activeModel = agentCfg.model || getProviderMeta(agentCfg.provider).defaultModel;

    if (this.usesClaude(agentCfg)) {
      if (session.claude) session.claude.replies = [];
      this.startClaudeChat(session, agentCfg, message);
      return this.toSnapshot(session, true);
    }
    if (agentCfg.provider !== 'builtin' && !agentCfg.apiKey) {
      this.pushMessage(session, {
        role: 'system',
        kind: 'text',
        text: `There is no API key for ${getProviderMeta(agentCfg.provider).name} yet, so the built-in rules answer. Add the key in "AI engine".`,
      });
    }
    if (agentCfg.provider !== 'builtin' && agentCfg.apiKey && session.page && !session.page.isClosed()) {
      const handledByExternal = await this.tryExecuteWithExternalAgent(session, agentCfg, message);
      if (handledByExternal) {
        return this.toSnapshot(session, true);
      }
    }
    const task = understandTask(steps[0] ?? message);
    if ((task || steps.length > 1) && session.page && !session.page.isClosed()) {
      if (await this.runBuiltInSteps(session, steps, changedKeys.length > 0)) return this.toSnapshot(session, true);
    }
    if (intent.kind === 'open_login') {
      session.sawAuthPage = true;
      const adapter = getPlatformAdapter(platform);
      await this.navigate(user, platform, adapter.loginUrl);
      this.pushMessage(session, {
        role: 'agent',
        kind: 'text',
        text: `Opened ${adapter.name} sign-in page on the left. Click inside the left browser to log in, then click "Save Session" above.`,
      });
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'navigate') {
      await this.navigate(user, platform, intent.url);
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Navigated to ${session.currentUrl}. Say "inspect page", "search jobs", or "fill this form" next.`,
      });
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'go_back') {
      await this.historyAction(user, platform, 'back');
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Went back to ${session.currentUrl}.`,
      });
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'reload') {
      await this.historyAction(user, platform, 'reload');
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Reloaded ${session.currentUrl}.`,
      });
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'scroll' && session.page && !session.page.isClosed()) {
      await session.page.mouse.wheel(0, intent.deltaY).catch(() => undefined);
      await session.page.waitForTimeout(250).catch(() => undefined);
      await this.captureFallbackFrame(session);
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Scrolled ${intent.deltaY > 0 ? 'down' : 'up'} on the live page.`,
      });
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'click_target' && session.page && !session.page.isClosed()) {
      const controls = await this.inspectControls(session.page);
      const indexed = distillControlsToDomMap(controls, 60);
      let targetEl: IndexedDomElement | undefined;
      if (typeof intent.markId === 'number') {
        targetEl = indexed.find((e) => e.id === intent.markId);
      } else if (intent.query) {
        const q = intent.query.toLowerCase();
        targetEl =
          indexed.find((e) => e.text.toLowerCase() === q || e.label.toLowerCase() === q) ??
          indexed.find((e) => `${e.text} ${e.label} ${e.placeholder}`.toLowerCase().includes(q));
      }
      const ctrl = targetEl ? controls.find((c) => c.index === targetEl.controlIndex) : undefined;
      if (ctrl && targetEl) {
        if (
          isFinalSubmitControl(ctrl) &&
          session.requirements.pauseBeforeSubmit &&
          !isProfileSave(ctrl, await this.identifyPage(session.page))
        ) {
          await this.pauseOnSubmitIfReady(session, [ctrl]);
          return this.toSnapshot(session, true);
        }
        await this.cursorClickControl(session, ctrl, `Clicking [#${targetEl.id}] ${targetEl.text || targetEl.label || ctrl.tag}`);
        await this.waitForSpaFormReady(session.page, 2200);
        await this.captureFallbackFrame(session);
        await this.evaluateGateAfterAction(session);
        this.pushMessage(session, {
          role: 'agent',
          kind: 'action',
          text: `Clicked [#${targetEl.id}] "${targetEl.text || targetEl.label || ctrl.tag}".`,
        });
      } else {
        this.pushMessage(session, {
          role: 'agent',
          kind: 'text',
          text: `Could not find ${intent.markId ? `element #${intent.markId}` : `"${intent.query}"`} on this screen. Toggle "Marks" above the browser to view exact element numbers.`,
        });
      }
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'inspect') {
      await this.runInspectPage(session);
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'find_and_apply') {
      await this.syncProfileIntoSession(session);
      const foundJobs = await this.runSearchJobs(session);
      if (!session.pauseReason && !session.abortWork) {
        if (foundJobs.length > 0) {
          const batchLimit = Math.min(intent.maxJobs ?? session.requirements.maxJobsPerBatch ?? 5, 10);
          const selectedIds = foundJobs.slice(0, batchLimit).map((j) => j.id);
          await this.applyQueueJobs(user, platform, {
            jobIds: selectedIds,
            pauseBeforeSubmit: session.requirements.pauseBeforeSubmit,
          });
        } else {
          const savedJobs = await this.store.listJobs(user, { platform, status: 'saved' });
          if (savedJobs.length > 0) {
            this.pushMessage(session, {
              role: 'agent',
              kind: 'text',
              text: `I found ${savedJobs.length} job(s), saved them for your review because I'm not sure they fit your profile yet. Check them in the Job queue to approve and apply.`,
            });
          }
        }
      }
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'search_jobs') {
      await this.syncProfileIntoSession(session);
      await this.runSearchJobs(session);
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'fill_form') {
      if (session.page && !session.page.isClosed()) {
        await this.waitForApplicationFields(session.page);
        const controls = await this.inspectControls(session.page);
        const identity = await this.identifyPage(session.page);
        if (isProfilePage(identity) && controls.some((c) => isProfileSave(c, identity))) {
          await this.runBuiltInTask(session, { kind: 'profile_fill', updateAll: false, loose: false }, message, []);
          return this.toSnapshot(session, true);
        }
        const hasForm = hasRealApplicationForm(controls) || Boolean(this.findNextStepControl(controls));
        const submitCtrl = this.findSubmitControl(controls);
        if (!hasForm && submitCtrl && submitCtrl.tag !== 'a') {
          // One-click apply/submit button without inputs — pause cleanly instead of submitting.
          await this.pauseOnSubmitIfReady(session, controls);
          return this.toSnapshot(session, true);
        }
        if (!hasForm) {
          const reqTarget = extractRequestedJobTarget(message);
          await this.applyOpenJobPage(session, {
            pauseBeforeSubmit: true,
            jobTitle: reqTarget.title,
            company: reqTarget.company,
            excludedCompany: reqTarget.excludedCompany,
            fromBatchQueue: false,
          });
          return this.toSnapshot(session, true);
        }
      }
      await this.runFillForm(session);
      if (!session.pauseReason && !session.abortWork) {
        await this.pauseOnSubmitIfReady(session);
      }
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'apply_jobs') {
      await this.syncProfileIntoSession(session);
      const reqTarget = extractRequestedJobTarget(message);
      await this.runApplyCurrentOrQueued(session, reqTarget);
      return this.toSnapshot(session, true);
    }
    if (intent.kind === 'set_requirements') {
      this.pushMessage(session, {
        role: 'agent',
        kind: 'text',
        text: `Requirements saved for ${session.requirements.targetRole} in ${session.requirements.location}. Ask me to "Search jobs" or "Fill this form" to watch the cursor work on the left!`,
      });
      return this.toSnapshot(session, false);
    }

    this.pushMessage(session, { role: 'agent', kind: 'text', text: await this.describeOpenPage(session) });
    return this.toSnapshot(session, false);
  }

  private async identifyPage(page: Page): Promise<PageIdentity> {
    const heading = await page
      .evaluate(() => `${document.title} ${document.querySelector('h1')?.textContent || ''}`.replace(/\s+/g, ' ').trim())
      .catch(() => '');
    return { url: page.url(), heading };
  }

  /** Says honestly what is open and what can be asked. Used when a message was not understood. */
  private async describeOpenPage(session: ManagedSession): Promise<string> {
    const site = getPlatformAdapter(session.platform).name;
    const examples = `"Complete my profile on this site", "Update my headline to …", "Find ${session.requirements.targetRole} jobs and apply", "Fill this form", or a question about the page`;
    if (!session.page || session.page.isClosed()) return `I am ready for ${site}. You can say: ${examples}.`;
    const [controls, text, gate, identity] = await Promise.all([
      this.inspectControls(session.page),
      this.readPageText(session.page),
      detectPortalGate(session.page),
      this.identifyPage(session.page),
    ]);
    const kind = detectPageArchetype({
      url: identity.url,
      title: session.pageTitle,
      bodyText: text.slice(0, 1500),
      controls,
      hasLoginGate: gate.kind === 'login',
      hasCaptchaGate: gate.kind === 'captcha',
    });
    let sees = identity.heading ? `The page "${identity.heading.slice(0, 80)}" is open.` : '';
    let next = '';
    if (kind === 'login') {
      sees = `${site} asks you to sign in.`;
      next = 'Sign in on the left, or press "Use my Chrome login". Then tell me what to do.';
    } else if (isProfilePage(identity)) {
      sees = `Your profile on ${site} is open.`;
      next = 'Say "Complete my profile" and I show you what I would fill in.';
    } else if (kind === 'application_form') {
      sees = 'An application form is open.';
      next = 'Say "Fill this form" and I fill it with your details and resume.';
    } else if (kind === 'job_listing') {
      sees = 'A job is open.';
      next = 'Say "Apply" and I open the application and fill it.';
    }
    return `${[sees, next].filter(Boolean).join(' ')} I follow fixed steps and did not find one for your message. You can say: ${examples}.`.trim();
  }

  private async createSiteProfileHost(session: ManagedSession): Promise<SiteProfileHost> {
    const [profile, resumePath, trainedRules] = await Promise.all([
      this.store.getProfile(session.user),
      this.store.getLocalResumeForPlaywright(session.user),
      this.store.listTrainedAnswers(session.user.id),
    ]);
    const known = [serializeCandidateProfileForAgent(profile), ...trainedRules.map((r) => r.answer)].join('\n');
    const adapter = getPlatformAdapter(session.platform);
    const page = (): Page => {
      if (!session.page || session.page.isClosed()) throw new Error('The browser page was closed.');
      return session.page;
    };
    const settle = async () => {
      await this.waitForSpaFormReady(page(), 3000);
      session.currentUrl = page().url();
      session.pageTitle = await page().title().catch(() => session.pageTitle);
      this.emitState(session);
    };
    return {
      page,
      settle,
      controls: () => this.inspectControls(page()),
      isInput: (c) => isApplicationFormControl(c) && !(c.tag === 'input' && ['file', 'password', 'hidden'].includes(c.type)),
      isResumeUpload,
      text: () => this.readPageText(page()),
      identity: () => this.identifyPage(page()),
      click: async (control, label) => {
        await this.cursorClickControl(session, control, label);
        await this.captureFallbackFrame(session);
      },
      clickMark: async (mark, label) => {
        const locator = page().locator(`[data-ap-open="${mark}"]`).first();
        await locator.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => undefined);
        const box = await locator.boundingBox({ timeout: 2000 }).catch(() => null);
        if (!box) return false;
        await this.cursorClickBox(session, this.clampViewportBox(box), label, locator);
        return true;
      },
      value: async (control) => {
        if (control.tag === 'select' || control.customCombobox) return control.valuePreview;
        const { locator } = await this.resolveLiveControlBox(page(), control);
        return (await locator?.inputValue({ timeout: 1000 }).catch(() => control.valuePreview)) ?? control.valuePreview;
      },
      near: async (control) => {
        const { locator } = await this.resolveLiveControlBox(page(), control);
        return (
          (await locator
            ?.evaluate((el) => {
              const box = el.closest('[role="dialog"], form, fieldset, section') ?? el.parentElement;
              return ((box as HTMLElement | null)?.innerText || '').slice(0, 4000);
            })
            .catch(() => '')) ?? ''
        );
      },
      type: async (control, value) => {
        const { locator } = await this.cursorClickControl(session, control, `Filling ${control.label || 'this box'}`, true);
        const entered = await this.typeVerifiedInputValue(page(), locator, control, value);
        this.scheduleFallbackFrame(session, 90);
        return entered;
      },
      addSkills: async (control, skills) => {
        const added: string[] = [];
        for (const skill of skills.slice(0, 15)) {
          if (session.abortWork) break;
          const { locator } = await this.cursorClickControl(session, control, `Adding ${skill}`, true);
          if (!locator) break;
          await locator.fill(skill).catch(() => undefined);
          const option = page()
            .locator('[role="option"]:visible, [class*="suggest" i] li:visible, [class*="dropdown" i] li:visible')
            .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(skill)}\\s*$`, 'i') })
            .first();
          const picked = await option.click({ timeout: 1500 }).then(() => true).catch(() => false);
          if (picked) added.push(skill);
          else await locator.fill('').catch(() => undefined);
        }
        return added;
      },
      upload: async (control) => {
        if (!resumePath) return false;
        const { locator } = await this.resolveLiveControlBox(page(), control);
        const done = (await locator?.setInputFiles(resumePath).then(() => true).catch(() => false)) ?? false;
        await page().waitForTimeout(1200).catch(() => undefined);
        return done;
      },
      navigate: async (url) => {
        await this.navigate(session.user, session.platform, url);
        session.status = 'working';
      },
      gate: async () => {
        const gated = await this.evaluateGateAfterAction(session);
        if (!gated) session.status = 'working';
        return gated;
      },
      errors: () => this.readFormValidationErrors(page(), page().url()),
      suggest: (control) => this.resolveFieldValue(control, profile, session.requirements, trainedRules, session.platform),
      refuse: (control, value, suggested, said) =>
        refuseAnswer(control, value, { known, replies: said, suggested, tickAllowed: false }),
      progress: (detail) => {
        const saving = session.plan.find((step) => step.id === PROFILE_SAVE_STEP);
        if (saving) this.updatePlanStep(session, saving.status === 'in_progress' ? saving.id : 'fill', 'in_progress', detail);
      },
      stopped: () => session.abortWork,
      skills: profile.skills.slice(0, 20),
      resumeFilename: resumePath ? profile.resumeFilename : '',
      profileUrls: [adapter.profileUrl, session.platform === 'company_ats' ? undefined : adapter.baseUrl].filter(
        (url): url is string => Boolean(url),
      ),
    };
  }

  /** Runs the steps of one message. Returns false when the older commands should handle it. */
  private async runBuiltInSteps(session: ManagedSession, steps: string[], changedWishes: boolean): Promise<boolean> {
    const [first = '', ...next] = steps;
    const task = understandTask(first);
    if (!task) {
      await this.answerChat(session.user, session.platform, first, [first], true);
      if (next.length > 0 && !session.pauseReason && !session.abortWork) await this.runNextSteps(session, next);
      return true;
    }
    if (task.kind === 'set_value' && !task.onSite && !task.save && changedWishes) {
      // "Set my notice period to 30 days" is a wish for the search, unless such a box is open.
      const identity = await this.identifyPage(session.page!);
      if (!isProfilePage(identity)) return false;
    }
    if (task.kind === 'profile_fill' && task.loose) {
      const identity = await this.identifyPage(session.page!);
      if (!isProfilePage(identity) && hasRealApplicationForm(await this.inspectControls(session.page!))) return false;
    }
    await this.runBuiltInTask(session, task, first, next);
    return true;
  }

  private async runNextSteps(session: ManagedSession, steps: string[]): Promise<void> {
    if (steps.length === 0 || session.abortWork || session.pauseReason) return;
    await this.answerChat(session.user, session.platform, steps[0]!, steps, true);
  }

  private async runBuiltInTask(session: ManagedSession, task: BuiltInTask, said: string, next: string[]): Promise<void> {
    const say = (text: string) => this.pushMessage(session, { role: 'agent', kind: 'text', text });
    const site = getPlatformAdapter(session.platform).name;
    const page = session.page!;
    let goOn = true;
    session.status = 'working';
    this.emitState(session);
    try {
      if (task.kind === 'ask_page') {
        const found = answerFromPage(task.question, await this.readPageText(page));
        say(
          found.length > 0
            ? `The page says: ${found.map((line) => `"${line}"`).join(' · ')}`
            : 'I could not find the answer on the open page. I can only read what is on the page. Open the right page, or ask with words that stand on it.',
        );
      } else if (task.kind === 'open_place') {
        const wanted = task.place.replace(/s$/, '');
        const target = (await this.inspectControls(page)).find(
          (c) => (c.tag === 'a' || c.tag === 'button' || c.role === 'link') && (c.text || c.label).length < 40 && (c.text || c.label).toLowerCase().includes(wanted),
        );
        const url = task.place === 'profile' ? getPlatformAdapter(session.platform).profileUrl : undefined;
        if (target) {
          await this.cursorClickControl(session, target, `Opening ${task.place}`);
          await this.waitForSpaFormReady(page, 2500);
        } else if (url) await this.navigate(session.user, session.platform, url);
        if (target || url) {
          await this.captureFallbackFrame(session);
          goOn = !(await this.evaluateGateAfterAction(session));
          if (goOn) say(`I opened "${(await this.identifyPage(page)).heading.slice(0, 80) || page.url()}".`);
        } else say(`I found no link to your ${task.place} on this page.`);
      } else {
        const host = await this.createSiteProfileHost(session);
        if (task.kind === 'profile_fill') this.showProfileSteps(session);
        if (task.kind === 'save') {
          const saved = await pressSave(host, await host.controls());
          say(
            saved.result === 'saved'
              ? 'Saved.'
              : saved.result === 'refused'
                ? `The site did not save it: ${saved.detail}`
                : saved.result === 'unclear'
                  ? 'I pressed Save, but the site did not confirm it. Please look on the left.'
                  : 'I see no Save button for your profile on this page. To keep your sign-in, say "save session".',
          );
        } else if (task.kind === 'set_value') {
          const result = await setSiteValue(host, { ...task, save: task.save || /^(?:please\s+)?(?:update|change|edit|replace)\b/i.test(said.trim()) }, said);
          if (result.kind === 'said') say(result.text);
          else goOn = false;
          if (result.kind === 'gated') this.waitForGate(session, task, said, next);
        } else {
          goOn = await this.showProfileChanges(session, host, task, said, next);
        }
        await this.captureFallbackFrame(session);
      }
    } catch (err) {
      goOn = false;
      if (!session.abortWork) say(`This did not work: ${err instanceof Error ? err.message.split('\n')[0]!.slice(0, 160) : 'the page did not answer'}. Please try again.`);
    } finally {
      if (!session.pauseReason) {
        session.status = 'ready';
        if (task.kind === 'profile_fill') {
          this.updatePlanStep(session, 'fill', goOn ? 'done' : 'pending', goOn ? `Done on ${site}` : undefined);
          if (goOn) this.updatePlanStep(session, PROFILE_SAVE_STEP, 'done', 'Nothing to save');
        }
        this.clearCursor(session);
      }
    }
    if (goOn) await this.runNextSteps(session, next);
  }

  private waitForGate(session: ManagedSession, task: Extract<BuiltInTask, { kind: 'profile_fill' | 'set_value' }>, said: string, next: string[]): void {
    session.builtIn = { waiting: 'gate', task, said, next };
    this.pushMessage(session, {
      role: 'agent',
      kind: 'text',
      text: 'When you are finished on the left, press "Done, continue" and I go on from there.',
    });
  }

  /** Reads the profile on the site and shows what would change. Returns true when there is nothing to wait for. */
  private async showProfileChanges(
    session: ManagedSession,
    host: SiteProfileHost,
    task: Extract<BuiltInTask, { kind: 'profile_fill' }>,
    said: string,
    next: string[],
  ): Promise<boolean> {
    const site = getPlatformAdapter(session.platform).name;
    const say = (text: string) => this.pushMessage(session, { role: 'agent', kind: 'text', text });
    say(`I open your profile on ${site} and compare it with your ApplyPilot details. I save nothing before you say yes.`);
    const reached = await reachSiteProfile(host);
    if (reached.kind === 'gated') {
      this.waitForGate(session, task, said, next);
      return false;
    }
    if (reached.kind === 'stopped') return false;
    if (reached.kind === 'not_found') {
      say(`I could not find your profile page on ${site}. Open the page where you edit your profile on the left, then say "Complete my profile" again.`);
      return false;
    }
    const plan = await planSiteProfile(host, reached);
    if (session.abortWork) return false;
    const line = (c: ProfilePlan['changes'][number]) => `• ${c.label}: ${c.from ? `"${c.from.slice(0, 60)}"` : 'empty'} → "${c.to.slice(0, 90)}"`;
    const notes = [
      plan.different.length > 0
        ? `These have another value on the site. I leave them, unless you say "update all":\n${plan.different.map(line).join('\n')}`
        : '',
      plan.needs.length > 0 ? `The site also needs these from you, they are not in your ApplyPilot profile: ${[...new Set(plan.needs)].slice(0, 8).join(', ')}.` : '',
    ].filter(Boolean);
    if (plan.changes.length === 0 && plan.different.length === 0) {
      say(['Your profile on this site already has everything that I know about you.', ...notes].join('\n\n'));
      return true;
    }
    const start =
      plan.changes.length > 0 ? `I would fill these:\n${plan.changes.map(line).join('\n')}` : 'Nothing is empty.';
    this.pushMessage(session, {
      role: 'agent',
      kind: 'text',
      text: [start, ...notes, plan.changes.length > 0 || task.updateAll ? 'Shall I save this?' : 'Say "update all" to change them.'].join('\n\n'),
    });
    session.builtIn = { waiting: 'yes', task, said, plan, updateAll: task.updateAll, next };
    session.filledReview = [...plan.changes, ...(task.updateAll ? plan.different : [])].map((c) => ({
      label: c.label,
      value: c.to.slice(0, 120),
      source: c.isResume ? ('resume' as const) : ('profile' as const),
      exact: true,
    }));
    session.pendingQuestions = [];
    session.status = 'waiting_review';
    session.pauseReason = 'review';
    session.pauseMessage = `Nothing is saved on ${site} yet.`;
    this.updatePlanStep(session, 'fill', 'done', 'Compared');
    this.updatePlanStep(session, PROFILE_SAVE_STEP, 'paused', 'Waiting for your yes');
    return false;
  }

  private async saveApprovedProfile(session: ManagedSession, updateAll: boolean): Promise<void> {
    const waiting = session.builtIn;
    if (!waiting?.plan || !session.page || session.page.isClosed()) return;
    session.builtIn = undefined;
    session.pauseReason = null;
    session.pauseMessage = null;
    session.filledReview = undefined;
    session.abortWork = false;
    session.status = 'working';
    this.updatePlanStep(session, PROFILE_SAVE_STEP, 'in_progress', 'You said yes');
    let report: string[] = [];
    try {
      report = await applySiteProfile(await this.createSiteProfileHost(session), waiting.plan, updateAll);
    } catch (err) {
      report.push(`I had to stop: ${err instanceof Error ? err.message.split('\n')[0]!.slice(0, 160) : 'the page did not answer'}.`);
    }
    if (!session.pauseReason) {
      session.status = 'ready';
      this.updatePlanStep(session, PROFILE_SAVE_STEP, 'done', 'Profile done');
      this.clearCursor(session);
    }
    await this.captureFallbackFrame(session);
    this.pushMessage(session, {
      role: 'agent',
      kind: 'text',
      text: report.join('\n') || (session.abortWork ? 'I stopped. Nothing more is saved.' : 'There was nothing to save.'),
    });
    await this.runNextSteps(session, waiting.next);
  }

  private usesClaude(cfg: AgentProviderConfig): boolean {
    return cfg.provider === 'claude_code' || (cfg.provider === 'claude' && Boolean(cfg.apiKey));
  }

  /** One application after the other with the user's own Claude plan, as its limits are made for one person. */
  private parallelJobs(session: ManagedSession): number {
    return session.activeProvider === 'claude_code' ? 1 : env.MAX_PARALLEL_JOBS;
  }

  private waitsForSave(session: ManagedSession): boolean {
    return Boolean(session.saveAsk && !session.saveAsk.approved);
  }

  /** Everything that is filled in on the page, to notice any change after the user said yes. */
  private async readFormValues(page: Page): Promise<string> {
    const parts = await Promise.all(
      page.frames().slice(0, 15).map((frame) =>
        withTimeout(
          frame.evaluate(() => {
            const out: string[] = [];
            const roots: Array<Document | ShadowRoot> = [document];
            while (roots.length > 0) {
              for (const el of Array.from(roots.pop()!.querySelectorAll('*'))) {
                if (el.shadowRoot) roots.push(el.shadowRoot);
                if (el instanceof HTMLInputElement) {
                  if (['hidden', 'password', 'submit', 'button'].includes(el.type)) continue;
                  out.push(`${el.name}=${el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value}`);
                } else if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
                  out.push(`${el.name}=${el.value}`);
                } else if (el instanceof HTMLElement && el.getAttribute('contenteditable') === 'true') {
                  out.push(el.innerText);
                } else if (el.hasAttribute('aria-checked')) {
                  out.push(String(el.getAttribute('aria-checked')));
                }
              }
            }
            return out.join('\n');
          }),
          3000,
        ).catch(() => 'unreadable'),
      ),
    );
    return parts.join('\n--\n');
  }

  /**
   * Saving on a job site changes the user's account, so it needs their yes. Returns true when the click has to wait.
   */
  private async asksBeforeSave(
    session: ManagedSession,
    control: AgentDomControl,
    controls: AgentDomControl[],
    badge: string,
  ): Promise<boolean> {
    if (!session.page || !saysSave(control)) return false;
    const fields = controls.filter(
      (c) => ['input', 'textarea', 'select'].includes(c.tag) && !['submit', 'button', 'hidden'].includes(c.type) && !c.inSearchOrNavChrome,
    );
    if (!isProfileSave(control, await this.identifyPage(session.page)) && (fields.length === 0 || hasRealApplicationForm(controls))) {
      return false;
    }
    const values = await this.readFormValues(session.page);
    const ask = session.saveAsk;
    session.saveAsk = undefined;
    if (ask?.approved && ask.values === values) return false;

    const profile = Object.values(await this.store.getProfile(session.user)).flat().map((v) => String(v ?? '').toLowerCase());
    session.filledReview = fields.flatMap((c): AgentFilledReviewItem[] => {
      const value = this.shownValue(c);
      const before = session.firstValues?.get(this.fieldKey(session, c)) ?? '';
      if (value === before) return [];
      const exact = value.length > 1 && profile.some((v) => v.includes(value.toLowerCase()));
      return [
        {
          label: (c.groupLabel || c.label || c.placeholder || c.name || 'Field').replace(/\s+/g, ' ').trim().slice(0, 80),
          value: before ? `${before} → ${value || 'empty'}` : value,
          source: exact ? 'profile' : 'ai',
          exact,
        },
      ];
    });
    session.saveAsk = { values, approved: false };
    session.status = 'waiting_review';
    session.pauseReason = 'review';
    session.pauseMessage = `May I press "${(control.text || control.label || 'Save').trim().slice(0, 40)}" on ${getPlatformAdapter(session.platform).name}? Nothing is saved yet.`;
    this.pushMessage(session, { role: 'agent', kind: 'gate', providerLabel: badge, text: session.pauseMessage });
    this.emitState(session);
    return true;
  }

  /** Enter in a field of a form with a save button can save it, past the question to the user. */
  private async enterCouldSave(page: Page, controls: AgentDomControl[]): Promise<boolean> {
    if (!controls.some((c) => saysSave(c))) return false;
    return page
      .evaluate(() => {
        const el = document.activeElement;
        return el instanceof HTMLButtonElement || (el instanceof HTMLInputElement && Boolean(el.form));
      })
      .catch(() => true);
  }

  private shownValue(control: AgentDomControl): string {
    if (control.type === 'checkbox' || control.type === 'radio') return control.checked ? 'ticked' : 'not ticked';
    return (control.selectedText || control.valuePreview || '').trim();
  }

  private fieldKey(session: ManagedSession, control: AgentDomControl): string {
    let page = session.currentUrl;
    try {
      page = new URL(page).pathname;
    } catch {
      // An address that cannot be read is used as it is.
    }
    return `${page}|${control.groupLabel ?? ''}|${control.label}|${control.name}|${control.id}`;
  }

  private isClaudeWorking(session: ManagedSession): boolean {
    const controller = session.claude?.controller;
    return Boolean(controller) && !controller!.signal.aborted;
  }

  /** Works in the background, so the user can write to the agent or stop it at any moment. */
  private startClaudeChat(session: ManagedSession, cfg: AgentProviderConfig, message: string): void {
    if (this.isClaudeWorking(session)) {
      session.claude!.inbox.push(message);
      return;
    }
    void this.runClaudeTask(session, cfg, message);
  }

  /** "Ask me before you submit" counts at once, also in the middle of a task. */
  private keepSubmitPauseIfAsked(session: ManagedSession, message: string): void {
    const loose = { ...session.requirements, pauseBeforeSubmit: false };
    if (!parseRequirementsFromMessage(message, loose).updated.pauseBeforeSubmit) return;
    session.requirements = { ...session.requirements, pauseBeforeSubmit: true };
    if (session.batchQueue) session.batchQueue.pauseBeforeSubmit = true;
  }

  private stopsBeforeSubmit(session: ManagedSession): boolean {
    return session.requirements.pauseBeforeSubmit || Boolean(session.batchQueue?.pauseBeforeSubmit);
  }

  private stopClaude(session: ManagedSession): void {
    if (!session.claude) return;
    session.claude.waiting = null;
    session.claude.controller?.abort();
  }

  /** The job of the running queue that is on screen, when it waits for the user. */
  private activeQueueRecord(session: ManagedSession): ParallelWorkerRecord | null {
    const activeId = session.batchQueue?.activeJobId;
    const rec = activeId ? session.parallelWorkers?.get(activeId) : undefined;
    return rec?.settled && (rec.outcome === 'gated' || rec.outcome === 'review') ? rec : null;
  }

  private describeContinue(reason: ManagedSession['pauseReason'], answered: boolean): string {
    const did =
      reason === 'login'
        ? 'The user has signed in.'
        : reason === 'captcha'
          ? 'The user has passed the robot check.'
          : answered
            ? 'The user has filled in what you asked for on the page.'
            : 'The user has checked the page and pressed Continue. They may have sent the application themselves.';
    return `${did} Read the page and go on with the task. If it is done, finish with what the page shows.`;
  }

  /** Goes on with a job of the queue that was waiting for the user, then with the rest of the queue. */
  private resumeQueueJob(session: ManagedSession, rec: ParallelWorkerRecord, resumedWith: string): void {
    const epoch = session.queueRunEpoch;
    const isStale = () => session.abortWork || session.queueRunEpoch !== epoch || !session.batchQueue;
    session.pauseReason = null;
    session.pauseMessage = null;
    session.status = 'working';
    rec.settled = false;
    rec.outcome = null;
    rec.status = 'applying';
    rec.detail = 'Going on…';
    this.publishParallelWorkerList(session);
    this.emitState(session);

    const run = async () => {
      await this.store.updateJob(session.user, rec.job.id, { status: 'applying', notes: 'Going on after your step.' });
      const outcome = await this.applyOpenJobPage(session, {
        pauseBeforeSubmit: Boolean(session.batchQueue?.pauseBeforeSubmit),
        jobTitle: rec.job.title,
        company: rec.job.company,
        fromBatchQueue: true,
        resumedWith,
      });
      if (isStale()) return;
      rec.outcome = outcome;
      const [status, detail]: [AgentBatchWorkerStatus['status'], string] =
        outcome === 'gated'
          ? session.pauseReason === 'captcha'
            ? ['waiting_captcha', 'CAPTCHA needed']
            : ['waiting_login', 'Login needed']
          : outcome === 'review'
            ? ['waiting_review', session.pauseMessage ?? 'Filled & ready for review']
            : outcome === 'applied'
              ? ['applied', 'Applied, and the page confirmed it']
              : outcome === 'needs_confirmation'
                ? ['needs_confirmation', 'Sent, but the page did not confirm it']
                : outcome === 'skipped'
                  ? ['skipped', 'The job is closed']
                  : ['failed', 'The application could not be finished'];
      rec.status = status;
      rec.detail = detail;
      await this.store.updateJob(session.user, rec.job.id, { status, notes: detail });
      if (outcome !== 'gated' && outcome !== 'review' && session.batchQueue) {
        session.batchQueue.pendingJobIds = session.batchQueue.pendingJobIds.filter((id) => id !== rec.job.id);
        session.batchQueue.completed += 1;
      } else {
        this.snapshotActiveJobIntoWorker(session);
      }
    };

    rec.promise = run()
      .catch((err) => {
        if (isStale()) return;
        rec.outcome = 'failed';
        rec.status = 'failed';
        rec.detail = err instanceof Error ? err.message.slice(0, 200) : 'Unable to process opening';
        void this.store.updateJob(session.user, rec.job.id, { status: 'failed', notes: rec.detail }).catch(() => undefined);
        if (session.batchQueue) {
          session.batchQueue.pendingJobIds = session.batchQueue.pendingJobIds.filter((id) => id !== rec.job.id);
          session.batchQueue.completed += 1;
        }
      })
      .finally(() => {
        rec.settled = true;
        if (isStale()) return;
        this.publishParallelWorkerList(session);
        this.emitState(session);
        if (!session.pauseReason) void this.advanceOrResumeBatchQueue(session, epoch);
      });
  }

  private async readPageText(page: Page | null): Promise<string> {
    if (!page || page.isClosed()) return '';
    const texts = await Promise.all(
      page
        .frames()
        .slice(0, 8)
        .map((frame) =>
          withTimeout(
            frame.evaluate(() => (document.body?.innerText ?? '').slice(0, 60_000)),
            2500,
          ).catch(() => ''),
        ),
    );
    return texts.filter((text) => text.trim()).join('\n\n');
  }

  private async scanPage(session: ManagedSession): Promise<PageScan<AgentDomControl>> {
    const page = session.page;
    if (!page || page.isClosed() || this.crashedPagesSet.has(page)) throw new Error('The browser page was closed.');
    await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
    const [controls, text, problems, gate, title] = await Promise.all([
      this.inspectControls(page),
      this.readPageText(page),
      this.readFormValidationErrors(page, page.url()),
      detectPortalGate(page),
      withTimeout(page.title(), 2000).catch(() => session.pageTitle),
    ]);
    session.lastControlsCount = controls.length;
    session.currentUrl = page.url() || session.currentUrl;
    session.pageTitle = title;
    session.firstValues ??= new Map();
    for (const control of controls) {
      const key = this.fieldKey(session, control);
      if (!session.firstValues.has(key)) session.firstValues.set(key, this.shownValue(control));
    }
    return {
      url: session.currentUrl,
      title,
      kind: detectPageArchetype({
        url: session.currentUrl,
        title,
        bodyText: text,
        controls,
        hasLoginGate: gate.kind === 'login',
        hasCaptchaGate: gate.kind === 'captcha',
      }),
      controls,
      problems,
      text,
      gate: gate.kind === 'none' ? null : gate.reason,
      confirmsSent: hasApplicationConfirmationText(text),
    };
  }

  /**
   * Gives the user's message to the Claude agent and lets it work until it is done or needs the user.
   * Claude decides the next step; the shared action runner and the answer guard decide what is allowed.
   */
  private async runClaudeTask(
    session: ManagedSession,
    cfg: AgentProviderConfig,
    message: string,
    job?: { jobTitle?: string; company?: string },
    /** The task was handed over by the agent in the chat of another site. Its words are not the user's words. */
    from?: ClaudeSessionState,
  ): Promise<ClaudeTaskResult> {
    if (session.claude?.running) await session.claude.running.catch(() => undefined);
    const model = cfg.model || getProviderMeta(cfg.provider).defaultModel;
    const previous = session.claude;
    const keep =
      previous &&
      !from &&
      previous.conversation.messages.length > 0 &&
      Boolean(previous.conversation.sessionId) === (cfg.provider === 'claude_code') &&
      previous.conversation.model === model && previous.conversation.contextTokens < CLAUDE_CONVERSATION_LIMIT;
    const state: ClaudeSessionState = keep
      ? previous
      : {
          conversation: { model, messages: [], contextTokens: 0 },
          controller: null,
          running: null,
          inbox: [],
          waiting: null,
          said: from ? [...from.said] : (previous?.said ?? []),
          replies: from ? [] : (previous?.replies ?? []),
          pressedSend: false,
          sites: new Map(),
          delegated: false,
        };
    state.delegated = Boolean(from);
    session.claude = state;
    const controller = new AbortController();
    state.controller = controller;
    state.waiting = null;
    state.pressedSend = false;
    if (!from) state.said.push(message);
    session.pauseReason = null;
    session.pauseMessage = null;
    session.activeModel = model;

    state.running = this.workWithClaude(session, state, cfg, message, controller.signal, job)
      .catch((err): ClaudeTaskResult => {
        this.pushMessage(session, {
          role: 'system',
          kind: 'text',
          text: `I had to stop: ${err instanceof Error ? err.message.slice(0, 200) : 'the browser did not answer'}`,
        });
        return { kind: 'failed', outcome: null };
      })
      .finally(() => {
        if (state.controller === controller) state.controller = null;
        state.running = null;
        // A yes to saving is only good for the turn it was given for.
        if (session.saveAsk?.approved) session.saveAsk = undefined;
        if (session.pauseReason) {
          state.waiting ??= session.pauseReason === 'review' ? 'review' : 'gate';
        } else if (!session.batchQueue) {
          session.status = 'ready';
        }
        session.cursor = {
          ...session.cursor,
          visible: session.cursor.visible && Boolean(session.pauseReason),
          clicking: false,
          mode: session.pauseReason ? 'paused' : 'idle',
          label: session.pauseReason ? 'Waiting for you' : 'Ready',
        };
        this.emitCursor(session);
        this.emitState(session);
        // Written in the last moment of the work: it still gets an answer.
        if (!controller.signal.aborted && !session.batchQueue && state.inbox.length > 0) {
          const late = state.inbox.splice(0).join('\n\n');
          setImmediate(() => {
            void this.answerChat(session.user, session.platform, late, [late], true).catch(() => undefined);
          });
        }
      });
    return state.running;
  }

  private async workWithClaude(
    session: ManagedSession,
    state: ClaudeSessionState,
    cfg: AgentProviderConfig,
    message: string,
    signal: AbortSignal,
    job?: { jobTitle?: string; company?: string },
  ): Promise<ClaudeTaskResult> {
    const label = 'Claude';
    const working = (what: string) => {
      session.status = 'working';
      session.cursor = { ...session.cursor, visible: true, mode: 'scanning', label: what, highlightBox: null };
      this.emitCursor(session);
      this.emitState(session);
    };
    working('Reading the page…');

    if (cfg.provider === 'claude_code' && !(await mayUseClaudePlan(this.store.dataDir, session.user))) {
      throw new Error('this account may not use the Claude plan. Open "AI engine" and choose another engine.');
    }
    const [profile, trainedRules, resumeText] = await Promise.all([
      this.store.getProfile(session.user),
      this.store.listTrainedAnswers(session.user.id),
      this.readResumeText(session.user),
    ]);
    const tools = createBrowserTools(this.createClaudeHost(session, state, profile, trainedRules, label, resumeText, cfg));
    const page = await tools.run('read_page', {});
    const isNew = state.conversation.messages.length === 0;
    const earlier = isNew
      ? session.messages
          .filter((m) => m.kind !== 'thought' && m.text !== message)
          .slice(-10)
          .map((m) => `${m.role === 'user' ? 'User' : 'You'}: ${m.text.slice(0, 300)}`)
      : [];
    const text = isNew
      ? buildOpening(
          {
            siteName: getPlatformAdapter(session.platform).name,
            profile: serializeCandidateProfileForAgent(profile),
            preferences: { ...session.requirements },
            trainedAnswers: trainedRules.slice(0, 60).map((r) => ({ question: r.questionPattern, answer: r.answer })),
            siteNotes: buildAtsPromptPlaybook(session.currentUrl).replaceAll('pause_for_human', 'ask_user'),
            jobTitle: job?.jobTitle,
            company: job?.company,
            earlier,
          },
          message,
        )
      : `${message}\n\nThe user's settings now: ${JSON.stringify(session.requirements)}`;
    state.conversation.messages.push({
      role: 'user',
      content: `${text}\n\nThe browser now:\n${typeof page.content === 'string' ? page.content : ''}`,
    });

    const runLoop: (options: Parameters<typeof runClaudeLoop>[0]) => Promise<ClaudeLoopEnd> =
      cfg.provider === 'claude_code' ? runClaudeCodeLoop : runClaudeLoop;
    const end = await runLoop({
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      system: CLAUDE_AGENT_SYSTEM,
      conversation: state.conversation,
      tools,
      signal,
      takeUserMessages: () => {
        const waiting = state.inbox.splice(0);
        state.said.push(...waiting);
        return waiting;
      },
      onWaiting: () => working('Thinking…'),
      onThinking: (thought) =>
        this.pushMessage(session, {
          role: 'agent',
          kind: 'thought',
          providerLabel: label,
          text: thought.length > 900 ? `${thought.slice(0, 900)}…` : thought,
        }),
      onText: (reply) => this.pushMessage(session, { role: 'agent', kind: 'text', providerLabel: label, text: reply }),
    });

    if (end.kind === 'failed') {
      this.pushMessage(session, { role: 'system', kind: 'text', providerLabel: label, text: end.message });
    }
    if (end.kind === 'finished') {
      session.plan = session.plan.map((step) => (step.status === 'in_progress' ? { ...step, status: 'done' } : step));
    }
    return { kind: end.kind, outcome: tools.outcome() };
  }

  private async readResumeText(user: AuthUser): Promise<string> {
    try {
      const resume = await this.store.readResumeBuffer(user);
      if (!resume) return '';
      return (await extractResumeTextAndLinks(resume.buffer, resume.filename, resume.mimeType)).text.trim().slice(0, 20_000);
    } catch {
      return '';
    }
  }

  private async describeSites(session: ManagedSession): Promise<string> {
    const connections = await this.store.getPlatforms(session.user);
    return connections
      .map((c) => {
        const here = c.platform === session.platform ? ' (this chat)' : '';
        return `${c.platform}: ${getPlatformAdapter(c.platform).name}${here}, ${c.sessionSaved ? 'the user signed in before' : 'not signed in yet'}`;
      })
      .join('\n');
  }

  /** Starts a task on another job site. It runs in the browser of that site, with a fresh conversation. */
  private async startOnSite(session: ManagedSession, state: ClaudeSessionState, cfg: AgentProviderConfig, site: string, task: string): Promise<string> {
    if (state.delegated || session.batchQueue || session.isBackgroundWorker) {
      return 'Not started: other sites can only be started from the main chat.';
    }
    const connection = (await this.store.getPlatforms(session.user)).find((c) => c.platform === site);
    if (!connection) return 'Not started: there is no such site. Use an id from list_sites.';
    if (connection.platform === session.platform) return 'Not started: this is the site you are on. Do it yourself with your other tools.';
    const working = [...state.sites.keys()].filter((id) => {
      const other = this.sessions.get(this.sessionKey(session.user.id, id));
      return other && this.isClaudeWorking(other);
    });
    if (working.length >= MAX_OTHER_SITES) return `Not started: ${working.join(' and ')} are still working. Use check_sites first.`;
    const other = await this.getActivePage(session.user, connection.platform);
    // A sign-in page that is simply open is no task: the helper sees it and asks the user to sign in.
    if (this.isClaudeWorking(other) || other.batchQueue || (other.pauseReason && (other.claude?.waiting || other.builtIn || other.saveAsk))) {
      return `Not started: ${site} is busy or waits for the user.`;
    }
    other.abortWork = false;
    other.requirements = { ...session.requirements };
    other.activeProvider = cfg.provider;
    this.pushMessage(other, { role: 'system', kind: 'text', text: `From your chat on ${getPlatformAdapter(session.platform).name}: ${task}` });
    state.sites.set(connection.platform, task);
    void this.runClaudeTask(other, cfg, task, undefined, state);
    return `Started on ${site}.`;
  }

  /** How the work on the other sites stands. Waits a little while all of them are still working. */
  private async checkSites(session: ManagedSession, state: ClaudeSessionState, seconds: number): Promise<string> {
    if (state.sites.size === 0) return 'Nothing was started on other sites.';
    const until = Date.now() + seconds * 1000;
    const read = () =>
      [...state.sites.keys()].map((site) => {
        const other = this.sessions.get(this.sessionKey(session.user.id, site));
        const last = other?.messages.filter((m) => m.role === 'agent' && m.kind !== 'thought').at(-1)?.text.slice(0, 700) ?? '';
        if (!other) return { working: false, text: `${site}: its browser was closed.` };
        if (this.isClaudeWorking(other)) return { working: true, text: `${site}: working. Last step: ${last}` };
        if (other.pauseReason) return { working: false, text: `${site}: waits for the user on that site: ${other.pauseMessage ?? last}` };
        return { working: false, text: `${site}: ended. ${last}` };
      });
    const before = read().filter((s) => s.working).length;
    let now = read();
    while (before > 0 && now.filter((s) => s.working).length === before && Date.now() < until && !session.abortWork) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      now = read();
    }
    return now.map((s) => s.text).join('\n');
  }

  /** What the Claude agent may do with this browser tab. */
  private createClaudeHost(
    session: ManagedSession,
    state: ClaudeSessionState,
    profile: CandidateProfile,
    trainedRules: AgentTrainedAnswer[],
    label: string,
    resumeText: string,
    cfg: AgentProviderConfig,
  ): BrowserHost<AgentDomControl> {
    const livePage = (): Page => {
      if (!session.page || session.page.isClosed()) throw new Error('The browser page was closed.');
      return session.page;
    };
    const profileText = Object.values(profile)
      .flat()
      .filter((value) => typeof value === 'string' || typeof value === 'number')
      .join('\n');

    return {
      scan: () => this.scanPage(session),
      resumeText: () => resumeText,
      listSites: () => this.describeSites(session),
      startOnSite: (site, task) => this.startOnSite(session, state, cfg, site, task),
      checkSites: (seconds) => this.checkSites(session, state, seconds),
      picture: async () => {
        const buffer = await livePage().screenshot({ type: 'jpeg', quality: 70, timeout: 8000 }).catch(() => null);
        return buffer ? buffer.toString('base64') : null;
      },
      stillThere: async (control) => Boolean((await this.resolveLiveControlBox(livePage(), control)).locator),
      act: async (step, scan) => {
        const page = livePage();
        const isClick = step.type === 'click';
        const popup = isClick ? page.waitForEvent('popup', { timeout: 4000 }).catch(() => null) : null;
        const before = page.url();
        const resumePath =
          step.type === 'upload_resume' ? await this.store.getLocalResumeForPlaywright(session.user) : null;
        const results = await this.executeLlmActions(session, scan.controls, resumePath, [step], label);
        if (isClick && !session.pauseReason) {
          const target = scan.controls.find((c) => c.index === step.controlIndex);
          if (target && isFinalSubmitControl(target) && hasRealApplicationForm(scan.controls)) state.pressedSend = true;
          const opened = await Promise.race([popup!, new Promise<null>((resolve) => setTimeout(() => resolve(null), 250))]);
          if (opened) {
            await this.followPopupOrNavigation(session, before, Promise.resolve(opened));
            await this.evaluateGateAfterAction(session);
          }
        }
        return results;
      },
      goTo: async (rawUrl) => {
        const url = normalizeTargetUrl(rawUrl);
        if (!url) throw new Error('This address is not allowed.');
        await livePage().goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await this.waitForSpaFormReady(livePage(), 2500);
        this.scheduleFallbackFrame(session, 200);
        await this.evaluateGateAfterAction(session);
      },
      goBack: async () => {
        await livePage().goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 });
        await this.waitForSpaFormReady(livePage(), 2000);
        this.scheduleFallbackFrame(session, 200);
        await this.evaluateGateAfterAction(session);
      },
      fillFromProfile: async () => {
        const result = await this.runFillFormDetailed(session, { askAi: false });
        return { filled: result.filledFields, alreadyRight: result.verifiedPrefilled, missing: result.missingRequired };
      },
      searchJobs: async (role, location) => {
        session.requirements = {
          ...session.requirements,
          targetRole: role || session.requirements.targetRole,
          location: location || session.requirements.location,
        };
        return this.runSearchJobs(session);
      },
      askUser: (question, controls) => {
        session.pendingQuestions = controls.map((c) => ({
          ref: c.ref,
          frameUrl: c.frameUrl,
          questionLabel: (c.groupLabel || c.label || c.placeholder || c.name || 'Question').replace(/[\u2731\u2732\uFE61*]/g, '').trim(),
          tag: c.tag,
          type: c.type,
          name: c.name,
        }));
        state.waiting = 'question';
        session.status = 'waiting_review';
        session.pauseReason = 'review';
        session.pauseMessage = question;
        this.pushMessage(session, { role: 'agent', kind: 'gate', providerLabel: label, text: question });
      },
      facts: (control): AnswerFacts => {
        const question = `${control.groupLabel || ''} ${control.name || ''} ${control.label || ''}`.trim();
        const suggestion =
          control.type === 'radio' || control.role === 'radio'
            ? this.resolveRadioGroupDefault([control], question, profile, session.requirements, trainedRules, session.platform)
                ?.desiredAnswer
            : this.resolveFieldValue(control, profile, session.requirements, trainedRules, session.platform)?.value;
        return {
          known: [
            profileText,
            resumeText,
            ...trainedRules.map((r) => r.answer),
            ...Object.values(session.requirements).filter((v) => typeof v === 'string'),
            ...state.said,
          ].join('\n'),
          replies: state.replies.join('\n'),
          suggested: suggestion ?? null,
          tickAllowed: this.resolveCheckboxAction(control, trainedRules, session.platform)?.desiredChecked === true,
        };
      },
      privateValues: [profile.email, profile.phone, profile.streetAddress, profile.dateOfBirth].filter(
        (value): value is string => typeof value === 'string' && value.trim().length >= 6,
      ),
      setPlan: (steps: PlanStepInput[]) => {
        // The login is saved when its step gets done, so that has to be remembered when the step goes away.
        session.loginNotSaved ||= session.plan.some((step) => step.id === 'login' && step.status !== 'done');
        session.plan = steps.map((step, i) => ({ id: `claude-${i + 1}`, title: step.title, status: step.status }));
        this.emitState(session);
      },
      note: (text, detail) =>
        void this.pushMessage(session, { role: 'agent', kind: 'action', providerLabel: label, text, detail }),
      isPaused: () => Boolean(session.pauseReason) || session.abortWork,
    };
  }

  private async tryExecuteWithExternalAgent(
    session: ManagedSession,
    cfg: { provider: AgentProviderId; model: string; baseUrl: string; apiKey: string },
    userMessage: string,
  ): Promise<boolean> {
    if (!session.page || session.page.isClosed()) return false;
    const providerMeta = getProviderMeta(cfg.provider);
    session.status = 'working';
    session.cursor = {
      ...session.cursor,
      visible: true,
      mode: 'scanning',
      label: `Thinking via ${providerMeta.name}…`,
    };
    this.emitCursor(session);
    this.emitState(session);

    try {
      if (await this.evaluateGateAfterAction(session)) return true;

      const recentMarks: string[] = [];
      const actionHistory: AgentActionHistoryEntry[] = [];
      let stuckWarning = '';
      let doneGuardRetries = 0;
      const maxTurns = 12;

      for (let turn = 0; turn < maxTurns; turn++) {
        if (session.abortWork || !session.page || session.page.isClosed() || this.crashedPagesSet.has(session.page)) break;
        if (await this.evaluateGateAfterAction(session)) return true;

        const [profile, controls, resumePath, trainedRules, overview, validationErrors] = await Promise.all([
          this.store.getProfile(session.user),
          this.inspectControls(session.page),
          this.store.getLocalResumeForPlaywright(session.user),
          this.store.listTrainedAnswers(session.user.id),
          this.analyzeExternalCareerPage(
            session.page,
            session.batchQueue?.activeJobTitle || session.requirements.targetRole,
            session.requirements.targetRole,
          ),
          this.readFormValidationErrors(session.page, session.currentUrl),
        ]);
        session.lastControlsCount = controls.length;

        const indexedElements = distillControlsToDomMap(controls, 55);
        const domMapText = formatDomMapForPrompt(indexedElements, 9000);
        const archetype = detectPageArchetype({
          url: session.page.url() || session.currentUrl,
          title: session.pageTitle,
          bodyText: overview.bodyTextSample || '',
          controls,
        });
        const somScreenshot = await captureSetOfMarksJpeg(session.page, indexedElements, 64);

        const requiredEmptyFields = controls
          .filter(
            (c) =>
              !c.inSearchOrNavChrome &&
              !isHoneypotControl(c) &&
              c.required &&
              (['input', 'textarea', 'select'].includes(c.tag) || c.role === 'combobox' || c.customCombobox) &&
              !['hidden', 'submit', 'button'].includes(c.type) &&
              !(c.valuePreview || '').trim(),
          )
          .map((c) => ({
            controlIndex: c.index,
            label: (c.groupLabel ? `${c.groupLabel}: ${c.label}` : c.label || c.placeholder || c.name || c.type).slice(0, 80),
            tag: c.tag,
            type: c.type,
          }));

        const careerMatches = overview.matchedCta
          ? [{ title: overview.matchedCta.matchedHeading, ctaLabel: overview.matchedCta.label }]
          : overview.visibleOpenings.map((t) => ({ title: t, ctaLabel: 'Visible opening' }));

        const prevUrl = session.page.url() || session.currentUrl;
        const prevControlCount = controls.length;

        const plan = await planWithExternalAgent({
          provider: cfg.provider,
          model: cfg.model,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
          platformName: getPlatformAdapter(session.platform).name,
          currentUrl: prevUrl,
          pageTitle: session.pageTitle,
          userMessage,
          requirements: { ...session.requirements },
          profile,
          controls,
          screenshotBase64: somScreenshot,
          pageContext: {
            headings: overview.headings,
            bodyTextSample: overview.bodyTextSample,
            careerMatches,
            validationErrors,
            requiredEmptyFields,
            stuckWarning: stuckWarning || undefined,
            pageArchetype: archetype,
            domMapText,
            actionHistory,
            hasScreenshot: Boolean(somScreenshot),
            trainedRules: trainedRules.slice(0, 20).map((r) => ({
              questionPattern: r.questionPattern,
              answer: r.answer,
            })),
          },
        });

        const badge = `${providerMeta.name} · ${plan.modelUsed}${plan.usedVision ? ' · Vision' : ''}${plan.repairedJson ? ' · Repaired' : ''} (${plan.latencyMs}ms)`;
        session.activeModel = plan.modelUsed;

        const detailParts = [plan.evaluation, plan.thought, plan.nextGoal ? `Next: ${plan.nextGoal}` : '']
          .filter(Boolean)
          .join(' · ');

        if (plan.reply) {
          this.pushMessage(session, {
            role: 'agent',
            kind: plan.actions.length > 0 ? 'action' : 'text',
            providerLabel: badge,
            text: plan.reply,
            detail: detailParts || undefined,
          });
        }

        const rejectedResults: AgentActionExecutionResult[] = (plan.rejectedActions ?? []).map((r) => ({
          action: r.type,
          ok: false,
          detail: r.reason,
        }));

        const recordTrace = (entry: Omit<AgentTraceEntry, 'turn' | 'timestamp'>) => {
          if (!session.trace) session.trace = [];
          session.trace.push({
            turn: turn + 1,
            timestamp: new Date().toISOString(),
            ...entry,
          });
          if (session.trace.length > 40) {
            session.trace.splice(0, session.trace.length - 40);
          }
        };

        if (plan.actions.length === 0) {
          if (rejectedResults.length > 0 && turn < maxTurns - 1) {
            actionHistory.push({
              turn: turn + 1,
              url: prevUrl,
              archetype,
              summary: 'all_actions_rejected',
              outcome: 'rejected_invalid_or_honeypot_actions',
              actionResults: rejectedResults,
              validationErrors,
              latencyMs: plan.latencyMs,
            });
            stuckWarning = `All planned actions were rejected: ${rejectedResults.map((r) => r.detail).join('; ')}. Use valid ctrl=<controlIndex> integers from indexedElements and never target honeypot fields.`;
            recordTrace({
              url: prevUrl,
              archetype,
              provider: plan.providerUsed,
              model: plan.modelUsed,
              usedVision: Boolean(plan.usedVision),
              repairedJson: Boolean(plan.repairedJson),
              latencyMs: plan.latencyMs,
              usage: plan.usage,
              evaluation: plan.evaluation,
              thought: plan.thought,
              nextGoal: plan.nextGoal,
              reply: plan.reply,
              done: false,
              actions: [],
              rejectedActions: plan.rejectedActions,
              actionResults: rejectedResults,
              validationErrors,
              outcome: 'rejected_invalid_or_honeypot_actions',
            });
            continue;
          }
          recordTrace({
            url: prevUrl,
            archetype,
            provider: plan.providerUsed,
            model: plan.modelUsed,
            usedVision: Boolean(plan.usedVision),
            repairedJson: Boolean(plan.repairedJson),
            latencyMs: plan.latencyMs,
            usage: plan.usage,
            evaluation: plan.evaluation,
            thought: plan.thought,
            nextGoal: plan.nextGoal,
            reply: plan.reply,
            done: Boolean(plan.done),
            actions: [],
            rejectedActions: plan.rejectedActions,
            actionResults: rejectedResults,
            validationErrors,
            outcome: 'no_actions',
          });
          break;
        }

        const semanticActionKey = plan.actions
          .map((a) => {
            if (a.type === 'click' || a.type === 'fill' || a.type === 'select_option' || a.type === 'upload_resume') {
              const target = controls.find((c) => c.index === a.controlIndex);
              const val = 'value' in a ? `=${a.value.slice(0, 40)}` : '';
              return `${a.type}:${target?.label || target?.text || a.controlIndex}${val}`;
            }
            return a.type;
          })
          .join('|');
        const errKey = validationErrors.join(';').slice(0, 140);
        const turnMark = `${prevUrl}::${archetype}::${semanticActionKey}::${errKey}`;
        recentMarks.push(turnMark);
        const repeatCount = recentMarks.filter((m) => m === turnMark).length;
        if (repeatCount >= 3) {
          this.pushMessage(session, {
            role: 'system',
            kind: 'text',
            providerLabel: providerMeta.name,
            text: 'Stopped repeated external agent loop safely.',
          });
          recordTrace({
            url: prevUrl,
            archetype,
            provider: plan.providerUsed,
            model: plan.modelUsed,
            usedVision: Boolean(plan.usedVision),
            repairedJson: Boolean(plan.repairedJson),
            latencyMs: plan.latencyMs,
            usage: plan.usage,
            evaluation: plan.evaluation,
            thought: plan.thought,
            nextGoal: plan.nextGoal,
            reply: plan.reply,
            done: false,
            actions: plan.actions,
            rejectedActions: plan.rejectedActions,
            actionResults: rejectedResults,
            validationErrors,
            outcome: 'stopped_repeated_loop',
          });
          break;
        }

        const actionSummary = plan.actions
          .map((a) =>
            a.type === 'click' || a.type === 'fill' || a.type === 'select_option' || a.type === 'upload_resume'
              ? `${a.type}(ctrl=${a.controlIndex})`
              : a.type,
          )
          .join(', ');

        const hitDoneAction = plan.actions.some((a) => a.type === 'done');
        const execResults = await this.executeLlmActions(session, controls, resumePath, plan.actions, badge);
        const allActionResults = [...rejectedResults, ...execResults];
        const failedCount = allActionResults.filter((r) => !r.ok).length;

        const pageAlive = Boolean(session.page && !session.page.isClosed() && !this.crashedPagesSet.has(session.page));
        const afterUrl = pageAlive ? session.page!.url() : prevUrl;
        const afterCount = pageAlive
          ? await session.page!.locator('input, select, textarea, button, a[href]').count().catch(() => prevControlCount)
          : prevControlCount;
        const afterValidationErrors = pageAlive
          ? await this.readFormValidationErrors(session.page!, afterUrl)
          : [];

        const shouldGuardDone =
          !session.pauseReason &&
          !session.abortWork &&
          (plan.done || hitDoneAction) &&
          archetype === 'application_form' &&
          afterValidationErrors.length > 0 &&
          doneGuardRetries < 2;

        const outcome =
          session.pauseReason
            ? `paused:${session.pauseReason}`
            : !pageAlive
              ? 'page_closed_or_crashed'
              : shouldGuardDone
                ? 'blocked_premature_done_validation_errors'
                : afterUrl !== prevUrl
                  ? `navigated->${afterUrl}`
                  : failedCount > 0
                    ? `partial_failure(${failedCount}_failed)`
                    : afterCount !== prevControlCount
                      ? `dom_updated(${prevControlCount}->${afterCount})`
                      : 'verified_same_page';

        actionHistory.push({
          turn: turn + 1,
          url: prevUrl,
          archetype,
          summary: actionSummary,
          outcome,
          actionResults: allActionResults,
          validationErrors: afterValidationErrors,
          latencyMs: plan.latencyMs,
        });

        recordTrace({
          url: prevUrl,
          archetype,
          provider: plan.providerUsed,
          model: plan.modelUsed,
          usedVision: Boolean(plan.usedVision),
          repairedJson: Boolean(plan.repairedJson),
          latencyMs: plan.latencyMs,
          usage: plan.usage,
          evaluation: plan.evaluation,
          thought: plan.thought,
          nextGoal: plan.nextGoal,
          reply: plan.reply,
          done: Boolean((plan.done || hitDoneAction) && !shouldGuardDone),
          actions: plan.actions,
          rejectedActions: plan.rejectedActions,
          actionResults: allActionResults,
          validationErrors: afterValidationErrors,
          outcome,
        });

        if (!pageAlive) break;

        if (shouldGuardDone) {
          doneGuardRetries++;
          stuckWarning = `Cannot mark done yet: ${afterValidationErrors.length} form validation error(s) remain: ${afterValidationErrors.slice(0, 4).join('; ')}. Fix them first or call pause_for_human if user input is required.`;
          continue;
        }

        if (failedCount > 0) {
          const failureDetails = allActionResults
            .filter((r) => !r.ok)
            .map((r) => `${r.action}: ${r.detail}`)
            .join('; ');
          stuckWarning = `Some actions failed verification: ${failureDetails}. Adjust target controlIndex/value or try keyboard/scroll fallback.`;
        } else if (repeatCount === 2) {
          stuckWarning =
            'Previous identical actions did not change the page state. Try a different controlIndex, scroll, keyboard navigation, or pause_for_human.';
        } else {
          stuckWarning = '';
        }

        if (session.pauseReason || session.abortWork || plan.done || hitDoneAction) break;
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'External provider unavailable';
      this.pushMessage(session, {
        role: 'system',
        kind: 'text',
        providerLabel: providerMeta.name,
        text: `${providerMeta.name} request failed: ${msg.slice(0, 220)}. Built-in fallback was skipped — check your API key/model or switch back to Built-in mode.`,
      });
      session.status = 'error';
      session.cursor = { ...session.cursor, visible: false, mode: 'idle', highlightBox: null };
      this.emitCursor(session);
      this.emitState(session);
      return true;
    }
  }

  /** A button that says "Continue" but sends the application. */
  private async looksLikeDisguisedSubmit(page: Page, control: AgentDomControl): Promise<boolean> {
    const scope = control.frameUrl ? page.frames().find((f) => f.url() === control.frameUrl) ?? page : page;
    return scope
      .evaluate((ref) => {
        const findByRef = (root: Document | ShadowRoot, r: string): Element | null => {
          const direct = root.querySelector(`[data-ap-ref="${r}"]`);
          if (direct) return direct;
          const all = root.querySelectorAll('*');
          for (let i = 0; i < all.length; i++) {
            const sr = (all[i] as HTMLElement).shadowRoot;
            if (sr) {
              const hit = findByRef(sr, r);
              if (hit) return hit;
            }
          }
          return null;
        };
        const btn = ref ? findByRef(document, ref) : null;
        const attrText = btn
          ? `${btn.getAttribute('data-action') || ''} ${btn.getAttribute('data-testid') || ''} ${btn.getAttribute('name') || ''} ${btn.getAttribute('id') || ''} ${btn.getAttribute('aria-label') || ''}`
          : '';
        if (/(final[-_\s]?submit|send[-_\s]?app|complete[-_\s]?app|submit[-_\s]?app)/i.test(attrText)) {
          return true;
        }
        const body = (document.body?.innerText || '').replace(/\s+/g, ' ');
        return /\b(?:review\s+your\s+(?:answers|application)\s+and\s+submit|permanently\s+submit\s+your\s+application|final\s+review\s+step.*submit)\b/i.test(body);
      }, control.ref)
      .catch(() => false);
  }

  /** True when this click would send an application and the user wants to check it first. */
  private async sendsApplication(
    session: ManagedSession,
    control: AgentDomControl,
    controls: AgentDomControl[],
  ): Promise<boolean> {
    if (!this.stopsBeforeSubmit(session) || !session.page) return false;
    const text = `${control.text} ${control.label}`;
    // On a job page without a form, "Apply now" only opens the application.
    const opensForm = /\bapply\b/i.test(text) && !/\b(?:submit|send|finish|complete|confirm)\b/i.test(text);
    if (opensForm && !hasRealApplicationForm(controls)) return false;
    if (isProfileSave(control, await this.identifyPage(session.page))) return false;
    if (isFinalSubmitControl(control)) return true;
    const isButton = control.tag === 'button' || control.type === 'submit' || control.role === 'button';
    if (!isButton || control.inSearchOrNavChrome || /\b(?:back|previous|edit|cancel|close|save\s+draft)\b/i.test(text)) {
      return false;
    }
    return this.looksLikeDisguisedSubmit(session.page, control);
  }

  private async executeLlmActions(
    session: ManagedSession,
    controls: AgentDomControl[],
    resumePath: string | null,
    actions: LlmActionStep[],
    badge: string,
  ): Promise<AgentActionExecutionResult[]> {
    const results: AgentActionExecutionResult[] = [];
    if (!session.page || session.page.isClosed() || this.crashedPagesSet.has(session.page)) {
      return [{ action: 'session', ok: false, detail: 'Browser page is closed or crashed' }];
    }
    for (const step of actions) {
      if (session.abortWork || !session.page || session.page.isClosed() || this.crashedPagesSet.has(session.page)) {
        results.push({ action: step.type, ok: false, detail: 'Aborted because page closed or crashed' });
        break;
      }
      if (await this.evaluateGateAfterAction(session)) {
        results.push({ action: step.type, ok: true, detail: `Paused at ${session.pauseReason || 'gate'}` });
        return results;
      }

      if (step.type === 'pause_for_human') {
        session.status = 'waiting_review';
        session.pauseReason = 'review';
        session.pauseMessage = step.reason;
        session.cursor = { ...session.cursor, mode: 'paused', label: step.reason };
        this.pushMessage(session, {
          role: 'agent',
          kind: 'gate',
          providerLabel: badge,
          text: step.reason,
        });
        this.emitCursor(session);
        this.emitState(session);
        results.push({ action: 'pause_for_human', ok: true, detail: step.reason });
        return results;
      }

      if (step.type === 'done') {
        if (step.summary) {
          this.pushMessage(session, {
            role: 'agent',
            kind: 'action',
            providerLabel: badge,
            text: step.summary,
          });
        }
        results.push({ action: 'done', ok: true, detail: step.summary || 'Marked done' });
        break;
      }

      if (step.type === 'navigate') {
        const safeUrl = normalizeTargetUrl(step.url);
        if (safeUrl) {
          try {
            await this.navigate(session.user, session.platform, safeUrl);
            results.push({ action: 'navigate', ok: true, detail: `Navigated to ${safeUrl}` });
          } catch (err) {
            results.push({
              action: 'navigate',
              ok: false,
              detail: err instanceof Error ? err.message.slice(0, 140) : 'Navigation failed',
            });
          }
        } else {
          results.push({ action: 'navigate', ok: false, detail: 'Invalid or blocked URL' });
        }
        continue;
      }

      if (step.type === 'go_back') {
        await this.historyAction(session.user, session.platform, 'back');
        results.push({ action: 'go_back', ok: true, detail: `Now at ${session.page?.url() || session.currentUrl}` });
        continue;
      }

      if (step.type === 'wait') {
        await session.page.waitForTimeout(Math.max(200, Math.min(4000, step.ms ?? 800))).catch(() => undefined);
        this.scheduleFallbackFrame(session, 100);
        results.push({ action: 'wait', ok: true, detail: `Waited ${step.ms ?? 800}ms` });
        continue;
      }

      if (step.type === 'scroll') {
        await session.page.mouse.wheel(0, step.deltaY).catch(() => undefined);
        this.scheduleFallbackFrame(session, 100);
        results.push({ action: 'scroll', ok: true, detail: `Scrolled deltaY=${step.deltaY}` });
        continue;
      }

      if (step.type === 'press_key') {
        if (isFinalSubmitKeyPress(step.key, hasRealApplicationForm(controls)) && this.stopsBeforeSubmit(session)) {
          session.status = 'waiting_review';
          session.pauseReason = 'review';
          session.pauseMessage = `Paused before pressing "${step.key}" inside an application form. Review and submit when ready.`;
          this.pushMessage(session, {
            role: 'agent',
            kind: 'gate',
            providerLabel: badge,
            text: `Blocked "${step.key}" inside the application form until you review and approve submission.`,
          });
          this.emitState(session);
          results.push({
            action: `press_key(${step.key})`,
            ok: true,
            detail: `Paused before pressing ${step.key} inside application form`,
          });
          return results;
        }
        if (step.key === 'Enter' && (await this.enterCouldSave(session.page, controls))) {
          results.push({
            action: 'press_key',
            ok: false,
            detail: 'Not pressed: Enter could save this form. Click the option you want, or the save button.',
          });
          continue;
        }
        await session.page.keyboard.press(step.key).catch(() => undefined);
        this.scheduleFallbackFrame(session, 100);
        results.push({ action: 'press_key', ok: true, detail: `Pressed ${step.key}` });
        continue;
      }

      if (step.type === 'search_jobs') {
        if (step.role) session.requirements.targetRole = step.role;
        if (step.location) session.requirements.location = step.location;
        await this.runSearchJobs(session);
        results.push({ action: 'search_jobs', ok: true, detail: `Searched ${session.requirements.targetRole || 'jobs'}` });
        continue;
      }

      if (step.type === 'fill_profile_form') {
        await this.runFillForm(session);
        results.push({ action: 'fill_profile_form', ok: true, detail: 'Executed profile form autofill' });
        continue;
      }

      const target = controls.find((c) => c.index === step.controlIndex);
      if (!target) {
        results.push({
          action: `${step.type}(ctrl=${step.controlIndex})`,
          ok: false,
          detail: `Control ctrl=${step.controlIndex} not found on current page`,
        });
        continue;
      }

      if (step.type === 'upload_resume') {
        if (!resumePath) {
          results.push({
            action: `upload_resume(ctrl=${step.controlIndex})`,
            ok: false,
            detail: 'No resume file uploaded in user profile',
          });
          continue;
        }
        const resolved = await this.cursorClickControl(session, target, 'Uploading resume');
        const safeId = target.id.replace(/["\\]/g, '\\$&');
        const locator = resolved.locator
          ? resolved.locator
          : target.id
            ? session.page.locator(`[id="${safeId}"]`).first()
            : session.page.locator('input[type="file"]').first();
        try {
          await locator.setInputFiles(resumePath);
          await session.page.waitForTimeout(150).catch(() => undefined);
          const expectedName = path.basename(resumePath);
          const fileInfo = await locator
            .evaluate((el) => {
              const inp = el as HTMLInputElement;
              return {
                count: inp.files?.length ?? 0,
                name: inp.files?.[0]?.name ?? '',
              };
            })
            .catch(() => ({ count: 0, name: '' }));
          const verified = fileInfo.count > 0 || (await session.page.evaluate((fname) => (document.body?.innerText || '').includes(fname), expectedName).catch(() => false));
          results.push({
            action: `upload_resume(ctrl=${step.controlIndex})`,
            ok: verified,
            detail: verified ? `Attached ${fileInfo.name || expectedName}` : `Upload did not reflect ${expectedName} on input`,
            verifiedValue: fileInfo.name || (verified ? expectedName : undefined),
          });
        } catch (err) {
          results.push({
            action: `upload_resume(ctrl=${step.controlIndex})`,
            ok: false,
            detail: err instanceof Error ? err.message.slice(0, 140) : 'Resume upload failed',
          });
        }
        this.scheduleFallbackFrame(session, 100);
      } else if (step.type === 'fill') {
        const resolved = await this.cursorClickControl(
          session,
          target,
          `Filling ${step.fieldLabel || target.label || 'field'}`,
        );
        session.cursor = {
          ...session.cursor,
          mode: 'typing',
          label: `Entering ${step.fieldLabel || 'value'}`,
          highlightBox: resolved.box,
        };
        this.emitCursor(session);
        await this.typeVerifiedInputValue(session.page, resolved.locator, target, step.value);
        let actualValue = '';
        if (resolved.locator) {
          actualValue = await resolved.locator
            .evaluate((el) => {
              if ('value' in el && typeof (el as HTMLInputElement).value === 'string') {
                return (el as HTMLInputElement).value;
              }
              return el.textContent || '';
            })
            .catch(() => '');
        }
        const normActual = actualValue.trim();
        const normExpected = step.value.trim();
        const matched =
          !resolved.locator
            ? false
            : normActual === normExpected ||
              normActual.toLowerCase() === normExpected.toLowerCase() ||
              (normExpected.length > 0 && normActual.toLowerCase().includes(normExpected.toLowerCase()));
        results.push({
          action: `fill(ctrl=${step.controlIndex})`,
          ok: matched,
          detail: !resolved.locator
            ? `Element ctrl=${step.controlIndex} detached before fill`
            : matched
              ? `Verified value "${normActual.slice(0, 80)}"`
              : `Read-back mismatch: expected "${normExpected.slice(0, 60)}" but found "${normActual.slice(0, 60)}"`,
          verifiedValue: normActual ? normActual.slice(0, 100) : undefined,
        });
        this.scheduleFallbackFrame(session, 100);
      } else if (step.type === 'select_option') {
        const resolved = await this.cursorClickControl(
          session,
          target,
          `Selecting "${step.value}" in ${step.fieldLabel || target.label || 'dropdown'}`,
        );
        let selectedOk = false;
        let actualSelected = '';
        if (target.tag === 'select' && resolved.locator) {
          await resolved.locator
            .selectOption([{ label: step.value }, { value: step.value }])
            .catch(async () => {
              const best = matchBestSelectOption(target, step.value, target.label || '');
              if (best && resolved.locator) {
                await resolved.locator.selectOption(best.value).catch(() => undefined);
              }
            });
          const selInfo = await resolved.locator
            .evaluate((el) => {
              const s = el as HTMLSelectElement;
              const opt = s.selectedOptions?.[0];
              return { value: s.value || '', label: (opt?.text || '').trim() };
            })
            .catch(() => ({ value: '', label: '' }));
          actualSelected = selInfo.label || selInfo.value;
          const normTarget = step.value.trim().toLowerCase();
          selectedOk =
            Boolean(actualSelected) &&
            (actualSelected.toLowerCase() === normTarget ||
              selInfo.value.toLowerCase() === normTarget ||
              actualSelected.toLowerCase().includes(normTarget));
        } else {
          selectedOk = await this.selectListboxOptionWithFallback(session.page, resolved.locator, target, step.value);
          if (resolved.locator) {
            actualSelected = await resolved.locator
              .evaluate((el) => {
                const inp = el as HTMLInputElement;
                return (typeof inp.value === 'string' && inp.value.trim() ? inp.value : el.textContent || '').trim();
              })
              .catch(() => '');
          }
        }
        results.push({
          action: `select_option(ctrl=${step.controlIndex})`,
          ok: selectedOk,
          detail: selectedOk
            ? `Selected "${(actualSelected || step.value).slice(0, 80)}"`
            : `Option "${step.value.slice(0, 60)}" did not stick (current: "${actualSelected.slice(0, 60)}")`,
          verifiedValue: actualSelected ? actualSelected.slice(0, 100) : undefined,
        });
        this.scheduleFallbackFrame(session, 100);
      } else if (step.type === 'click') {
        if (await this.asksBeforeSave(session, target, controls, badge)) {
          results.push({
            action: `click(ctrl=${step.controlIndex})`,
            ok: true,
            detail: `Not pressed yet: the user looks at the changes before "${target.text || 'Save'}"`,
          });
          return results;
        }
        if (await this.sendsApplication(session, target, controls)) {
          const resolved = await this.resolveLiveControlBox(session.page, target);
          await this.moveCursorSmoothly(
            session,
            Math.round(resolved.box.x + resolved.box.width / 2),
            Math.round(resolved.box.y + resolved.box.height / 2),
            `Review "${target.text || 'Submit'}"`,
            'paused',
            resolved.box,
          );
          session.status = 'waiting_review';
          session.pauseReason = 'review';
          session.pauseMessage = 'Review filled inputs on the left and submit when ready.';
          this.pushMessage(session, {
            role: 'agent',
            kind: 'gate',
            providerLabel: badge,
            text: `Hovered "${target.text || 'Submit'}" for your review before final submit.`,
          });
          this.emitState(session);
          results.push({
            action: `click(ctrl=${step.controlIndex})`,
            ok: true,
            detail: `Paused before final Submit ("${target.text || 'Submit'}") for human review`,
          });
          return results;
        }
        const clicked = await this.cursorClickControl(session, target, step.reason || `Clicking ${target.text || target.label || 'control'}`);
        await this.waitForSpaFormReady(session.page, 1800);
        results.push({
          action: `click(ctrl=${step.controlIndex})`,
          ok: Boolean(clicked.locator || target.box.width > 0),
          detail: clicked.locator
            ? `Clicked "${(target.text || target.label || 'control').slice(0, 60)}"`
            : `Clicked fallback coordinates for ctrl=${step.controlIndex} (locator detached)`,
        });
        this.scheduleFallbackFrame(session, 120);
      }
    }

    session.status = 'ready';
    session.cursor = {
      ...session.cursor,
      visible: false,
      clicking: false,
      mode: 'idle',
      label: 'Ready',
      highlightBox: null,
    };
    this.emitCursor(session);
    this.emitState(session);
    await this.evaluateGateAfterAction(session);
    return results;
  }

  private clampViewportBox(raw: { x: number; y: number; width: number; height: number }): AgentCursorBox {
    const x = Math.max(0, Math.min(VIEWPORT_WIDTH - 4, Math.round(raw.x)));
    const y = Math.max(0, Math.min(VIEWPORT_HEIGHT - 4, Math.round(raw.y)));
    return {
      x,
      y,
      width: Math.max(8, Math.min(VIEWPORT_WIDTH - x, Math.round(raw.width))),
      height: Math.max(8, Math.min(VIEWPORT_HEIGHT - y, Math.round(raw.height))),
    };
  }

  /** Resolve a per-scan [data-ap-ref] locator across main or child frames, scroll into view, and return live geometry. */
  private async resolveLiveControlBox(
    page: Page,
    control: AgentDomControl,
  ): Promise<{ locator: Locator | null; box: AgentCursorBox }> {
    const fallbackBox = this.clampViewportBox(control.box);
    if (!control.ref) {
      return { locator: null, box: fallbackBox };
    }
    const safeRef = control.ref.replace(/["\\]/g, '\\$&');
    const scope =
      control.frameUrl
        ? page.frames().find((f) => f.url() === control.frameUrl) ?? page
        : page;
    const locator = scope.locator(`[data-ap-ref="${safeRef}"]`).first();
    const count = await locator.count().catch(() => 0);
    if (count === 0) {
      return { locator: null, box: fallbackBox };
    }
    if (control.offscreen || control.box.y + control.box.height > VIEWPORT_HEIGHT || control.box.y < 0) {
      await locator.scrollIntoViewIfNeeded().catch(() => undefined);
    }
    const fresh = await locator.boundingBox().catch(() => null);
    if (fresh && fresh.width >= 6 && fresh.height >= 6) {
      return { locator, box: this.clampViewportBox(fresh) };
    }
    if (fresh) {
      // Dropdowns such as react-select hold a search input 3 pixels wide: click the visible box around it.
      const around = await locator
        .evaluate((el) => {
          const own = el.getBoundingClientRect();
          let node = el.parentElement;
          for (let i = 0; node && i < 6; i++, node = node.parentElement) {
            const r = node.getBoundingClientRect();
            if (r.width >= 60 && r.height >= 16) {
              return { dx: r.left - own.left, dy: r.top - own.top, width: r.width, height: r.height };
            }
          }
          return null;
        })
        .catch(() => null);
      if (around) {
        return {
          locator,
          box: this.clampViewportBox({
            x: Math.round(fresh.x + around.dx),
            y: Math.round(fresh.y + around.dy),
            width: Math.round(around.width),
            height: Math.round(around.height),
          }),
        };
      }
    }
    return { locator, box: fallbackBox };
  }

  /** Application pages (Ashby, Workday…) often draw the form seconds after the page has loaded. */
  private async waitForApplicationFields(page: Page, mayReload = true): Promise<void> {
    if (page.isClosed()) return;
    const url = page.url();
    const isApplicationUrl = /\/(?:application|apply)(?:[/?#]|$)/i.test(url);
    const isBlank = await page
      .evaluate(() => (document.body?.innerText || '').trim().length < 120 && document.querySelectorAll('button, input').length < 2)
      .catch(() => false);
    if (!isApplicationUrl && !isBlank) return;
    const isKnownAts = Boolean(matchAtsPlaybook(url)) || /ashbyhq|greenhouse|lever\.co|workable|smartrecruiters|myworkdayjobs/i.test(url);
    const limitMs = isKnownAts ? 10_000 : 2_500;
    const deadline = Date.now() + limitMs;
    const fields = 'input:not([type="hidden"]):not([type="search"]), textarea, select, button[type="submit"]';
    while (Date.now() < deadline && !page.isClosed()) {
      for (const frame of page.frames()) {
        const visible = await frame
          .locator(fields)
          .filter({ visible: true })
          .count()
          .catch(() => 0);
        if (visible > 0) {
          await page.waitForTimeout(350).catch(() => undefined);
          return;
        }
      }
      await page.waitForTimeout(150).catch(() => undefined);
    }
    // Such a page sometimes stays empty on the first load. Nothing is typed yet, so refresh it once, as a person would.
    if (!mayReload || !isKnownAts || !isApplicationUrl || page.isClosed()) return;
    const gate = await detectPortalGate(page).catch(() => null);
    if (gate?.kind !== 'none') return;
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
    await this.waitForApplicationFields(page, false);
  }

  private async waitForSpaFormReady(page: Page, timeoutMs = 4500): Promise<void> {
    if (page.isClosed()) return;
    await page.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 3000) }).catch(() => undefined);
    await page
      .locator('main h1, main h2, main input, main textarea, main select, main [role="combobox"], main button, form input, [role="dialog"] input, iframe')
      .first()
      .waitFor({ state: 'visible', timeout: timeoutMs })
      .catch(() => undefined);
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      const furl = frame.url().toLowerCase();
      if (!furl || furl === 'about:blank') {
        const el = await frame.frameElement().catch(() => null);
        if (el) {
          await page.waitForTimeout(220).catch(() => undefined);
        }
      }
      if (!/(recaptcha|hcaptcha|turnstile|challenges\.cloudflare)/i.test(frame.url().toLowerCase())) {
        await frame.waitForLoadState('domcontentloaded', { timeout: 2500 }).catch(() => undefined);
        await frame
          .locator('input, select, textarea, button')
          .first()
          .waitFor({ state: 'visible', timeout: 1500 })
          .catch(() => undefined);
      }
    }
    await page.waitForTimeout(140).catch(() => undefined);
  }

  private clearCursor(session: ManagedSession, label = 'Ready'): void {
    session.cursor = {
      ...session.cursor,
      visible: false,
      clicking: false,
      mode: 'idle',
      label,
      highlightBox: null,
    };
    this.emitCursor(session);
  }

  private resetPlanForJobRun(session: ManagedSession): void {
    session.filledReview = [];
    session.lastRunHadInexactAnswer = false;
    this.showJobSteps(session);
    this.updatePlanStep(session, 'fill', 'pending', 'Scanning job page & form');
    this.updatePlanStep(session, 'review', 'pending', 'Human review / verification');
  }

  private async moveCursorSmoothly(
    session: ManagedSession,
    targetX: number,
    targetY: number,
    label: string,
    mode: AgentCursorState['mode'] = 'moving',
    highlightBox: AgentCursorBox | null = null,
    fast = false,
  ): Promise<void> {
    const startX = session.cursor.visible ? session.cursor.x : VIEWPORT_WIDTH * 0.65;
    const startY = session.cursor.visible ? session.cursor.y : VIEWPORT_HEIGHT * 0.35;
    const clampedTargetX = Math.max(2, Math.min(VIEWPORT_WIDTH - 2, targetX));
    const clampedTargetY = Math.max(2, Math.min(VIEWPORT_HEIGHT - 2, targetY));
    const steps = session.isBackgroundWorker ? 1 : fast ? 2 : 6;
    for (let i = 1; i <= steps; i++) {
      if (session.abortWork) return;
      const t = i / steps;
      const eased = 1 - Math.pow(1 - t, 3);
      session.cursor = {
        visible: true,
        x: Math.round(startX + (clampedTargetX - startX) * eased),
        y: Math.round(startY + (clampedTargetY - startY) * eased),
        clicking: false,
        mode,
        label,
        highlightBox: i >= steps - 1 ? highlightBox : null,
      };
      this.emitCursor(session);
      if (session.page && !session.page.isClosed()) {
        session.lastWheelPoint = null;
        await session.page.mouse.move(session.cursor.x, session.cursor.y).catch(() => undefined);
      }
      if (!session.isBackgroundWorker) {
        await new Promise((r) => setTimeout(r, fast ? 2 : 7));
      }
    }
  }

  private async cursorClickControl(
    session: ManagedSession,
    control: AgentDomControl,
    label: string,
    fast = false,
  ): Promise<{ locator: Locator | null; box: AgentCursorBox }> {
    if (!session.page || session.page.isClosed()) {
      return { locator: null, box: this.clampViewportBox(control.box) };
    }
    const resolved = await this.resolveLiveControlBox(session.page, control);
    await this.cursorClickBox(session, resolved.box, label, resolved.locator ?? undefined, fast);
    return resolved;
  }

  private async cursorClickBox(
    session: ManagedSession,
    box: AgentCursorBox,
    label: string,
    locator?: Locator,
    fast = false,
  ): Promise<void> {
    const cx = Math.round(box.x + box.width / 2);
    const cy = Math.round(box.y + box.height / 2);
    await this.moveCursorSmoothly(session, cx, cy, label, 'moving', box, fast);
    if (!session.page || session.page.isClosed() || session.abortWork) return;

    session.cursor = {
      visible: true,
      x: cx,
      y: cy,
      clicking: true,
      mode: 'clicking',
      label,
      highlightBox: box,
    };
    this.emitCursor(session);
    await session.page.mouse.click(cx, cy).catch(async () => {
      if (locator) {
        await locator.click({ force: true }).catch(() => undefined);
      }
    });
    await session.page.waitForTimeout(session.isBackgroundWorker ? 12 : fast ? 15 : 55);
    session.cursor = { ...session.cursor, clicking: false };
    this.emitCursor(session);
  }

  private async evaluateGateAfterAction(session: ManagedSession): Promise<boolean> {
    if (!session.page || session.page.isClosed()) return false;
    const gate = await detectPortalGate(session.page);
    if (gate.kind === 'captcha') {
      const accessDenied = isAccessDeniedGateReason(gate.reason);
      session.status = 'waiting_captcha';
      session.pauseReason = 'captcha';
      session.pauseMessage = accessDenied
        ? gate.reason
        : `${gate.reason} Solve it directly inside the left browser pane, then click Continue.`;
      session.cursor = {
        ...session.cursor,
        visible: !accessDenied,
        mode: 'paused',
        label: accessDenied ? 'Blocked: Access Denied by site' : 'Paused: Solve CAPTCHA on left',
        highlightBox: null,
      };
      this.updatePlanStep(session, 'review', 'paused', accessDenied ? 'access_denied' : gate.captchaType);
      this.pushMessage(session, {
        role: 'agent',
        kind: 'gate',
        text: accessDenied
          ? `${getPlatformAdapter(session.platform).name} blocked this browser/IP with Access Denied. Skip this job, open the external application URL directly, or run ApplyPilot locally.`
          : `Verification check (${gate.captchaType}) appeared on ${getPlatformAdapter(session.platform).name}. Please complete it manually in the left browser screen, then click "Continue After Verification" or type "done".`,
        detail: gate.reason,
      });
      this.emitCursor(session);
      this.emitState(session);
      return true;
    }

    if (gate.kind === 'login') {
      session.sawAuthPage = true;
      session.sessionSaved = false;
      session.status = 'waiting_login';
      session.pauseReason = 'login';
      session.pauseMessage = gate.reason;
      session.cursor = {
        ...session.cursor,
        visible: false,
        mode: 'paused',
        label: 'Sign in required',
      };
      this.updatePlanStep(session, 'login', 'paused', 'Log in on left screen');
      this.pushMessage(session, {
        role: 'agent',
        kind: 'gate',
        text: `${getPlatformAdapter(session.platform).name} is asking you to log in. Sign in inside the left browser viewport and click "Save Session" above.`,
      });
      this.emitCursor(session);
      this.emitState(session);
      return true;
    }

    session.status = 'ready';
    session.pauseReason = null;
    session.pauseMessage = null;

    const currentUrl = session.page.url() || session.currentUrl;
    const isStrictLoginUrl = isStrictAuthUrl(currentUrl);
    if (isStrictLoginUrl) {
      session.sawAuthPage = true;
    }
    const loginStep = session.plan.find((s) => s.id === 'login');
    const signedInDom = await isSignedInPortalDom(session.page);
    // Confirm signed-in after transitioning off auth, reaching dashboard, or observing logged-in account DOM
    const canConfirmSignedIn = session.sawAuthPage || isAuthenticatedDashboardUrl(currentUrl) || signedInDom;
    const loginOpen = loginStep ? loginStep.status !== 'done' : session.loginNotSaved;
    if (!isStrictLoginUrl && canConfirmSignedIn && loginOpen) {
      session.loginNotSaved = false;
      this.updatePlanStep(session, 'login', 'done', 'Signed in');
      if (session.context && !session.sessionSaved) {
        await this.persistContextStorageState(session.user, session.platform, session.context, true).catch(
          () => undefined,
        );
        session.sessionSaved = true;
      }
    }

    this.emitState(session);
    return false;
  }

  private async syncProfileIntoSession(session: ManagedSession): Promise<void> {
    try {
      const profile = await this.store.getProfile(session.user);
      const nextDefault = buildDefaultRequirements(profile);
      if (
        session.requirements.targetRole === 'Software Engineer' &&
        nextDefault.targetRole !== 'Software Engineer'
      ) {
        session.requirements.targetRole = nextDefault.targetRole;
      }
      if (!session.requirements.minSalary && nextDefault.minSalary) {
        session.requirements.minSalary = nextDefault.minSalary;
      }
      if (nextDefault.location && !session.requirements.location) {
        session.requirements.location = nextDefault.location;
      }
    } catch {
      // ignore transient profile read errors
    }
  }

  private async inspectControls(page: Page): Promise<AgentDomControl[]> {
    const framesToScan = [
      page.mainFrame(),
      ...page.frames().filter((f) => {
        if (f === page.mainFrame()) return false;
        const furl = f.url().toLowerCase();
        if (!furl || furl === 'about:blank') return false;
        return !/(recaptcha|hcaptcha|turnstile|challenges\.cloudflare)/i.test(furl);
      }),
    ];

    const allControls: AgentDomControl[] = [];
    for (let fi = 0; fi < framesToScan.length; fi++) {
      const frame = framesToScan[fi]!;
      const isChildFrame = frame !== page.mainFrame();
      let offsetX = 0;
      let offsetY = 0;
      if (isChildFrame) {
        const frameEl = await frame.frameElement().catch(() => null);
        const frameBox = frameEl ? await frameEl.boundingBox().catch(() => null) : null;
        if (!frameBox || frameBox.width < 80 || frameBox.height < 80) continue;
        offsetX = Math.round(frameBox.x);
        offsetY = Math.round(frameBox.y);
      }

      const remaining = 400 - allControls.length;
      if (remaining <= 0) break;

      const scanned = await frame
        .evaluate(
          ({ framePrefix, baseIdx, maxCount, ox, oy }) => {
            const roots: Array<Document | ShadowRoot> = [document];
            const walkShadowRoots = (root: Document | ShadowRoot) => {
              const all = root.querySelectorAll('*');
              for (let i = 0; i < all.length; i++) {
                const sr = (all[i] as HTMLElement).shadowRoot;
                if (sr) {
                  roots.push(sr);
                  walkShadowRoots(sr);
                }
              }
            };
            walkShadowRoots(document);
            for (const r of roots) {
              r.querySelectorAll('[data-ap-ref]').forEach((el) => el.removeAttribute('data-ap-ref'));
            }
            const qAll = (sel: string): Element[] => {
              const out: Element[] = [];
              for (const r of roots) {
                r.querySelectorAll(sel).forEach((el) => out.push(el));
              }
              return out;
            };
            const results: Array<{
              index: number;
              ref: string;
              tag: string;
              type: string;
              role: string;
              label: string;
              name: string;
              id: string;
              placeholder: string;
              autocomplete: string;
              dataTestId: string;
              required: boolean;
              checked?: boolean;
              offscreen: boolean;
              groupLabel?: string;
              options?: Array<{ value: string; text: string }>;
              selectedText?: string;
              min?: string;
              max?: string;
              customCombobox?: boolean;
              valuePreview: string;
              text: string;
              inSearchOrNavChrome: boolean;
              box: { x: number; y: number; width: number; height: number };
            }> = [];

            const prioritized = [
              ...qAll('input, textarea, select, [role="combobox"], [aria-haspopup="listbox"], [role="radio"], [role="checkbox"]'),
              ...qAll('button, [role="button"], input[type="submit"], a[id*="apply" i], a[href*="apply" i], a[data-testid*="apply" i]'),
              ...qAll('a[href]'),
            ];
            const seen = new Set<Element>();
            let localIdx = 0;

            const FIELD_SELECTOR =
              'input:not([type="hidden"]), textarea, select, [role="combobox"], [role="radio"], [role="checkbox"]';
            /** The question written next to a field, when no <label> is linked to it (Lever, custom forms). */
            const questionNear = (el: Element): string => {
              const own = el as HTMLInputElement;
              const isChoiceEl = el.matches('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]');
              let node = el.parentElement;
              for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
                if (/^(BODY|HTML|FORM|MAIN)$/.test(node.tagName)) break;
                const holdsOtherQuestion = Array.from(node.querySelectorAll(FIELD_SELECTOR)).some((other) => {
                  if (other === el || other.contains(el) || el.contains(other)) return false;
                  if (other.getAttribute('aria-hidden') === 'true') return false;
                  return !(isChoiceEl && own.name && (other as HTMLInputElement).name === own.name);
                });
                if (holdsOtherQuestion) break;
                const titles = node.querySelectorAll(
                  'label, legend, h3, h4, h5, [class*="label" i], [class*="question" i], [class*="title" i], [id*="label" i]',
                );
                for (const title of Array.from(titles)) {
                  if (title.contains(el) || title.querySelector(FIELD_SELECTOR)) continue;
                  if (!(title.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
                  if (title.closest('[role="listbox"], [class*="dropdown" i], [class*="option" i]')) continue;
                  if (title.tagName === 'LABEL' && (title as HTMLLabelElement).htmlFor && (isChoiceEl || own.type === 'file')) continue;
                  if (isChoiceEl && title.closest('label')?.querySelector(FIELD_SELECTOR)) continue;
                  const text = (title.textContent || '').replace(/\s+/g, ' ').trim();
                  if (text.length >= 2 && text.length <= 600) return text.slice(0, 240);
                }
              }
              return '';
            };
            const scrolledBy = (el: Element): number => {
              let total = window.scrollY;
              for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
                total += node.scrollTop;
              }
              return total;
            };

            for (const el of prioritized) {
              if (seen.has(el)) continue;
              seen.add(el);
              if (results.length >= maxCount) break;

              const tag = el.tagName.toLowerCase();
              const input = el as HTMLInputElement;
              const type = (input.type || tag).toLowerCase();
              if (type === 'hidden' || input.disabled || el.getAttribute('aria-disabled') === 'true') continue;

              const isFormField =
                /^(input|textarea|select)$/.test(tag)
                  ? !/^(submit|button|image|reset)$/.test(type)
                  : /^(combobox|radio|checkbox)$/.test(el.getAttribute('role') || '') || el.getAttribute('aria-haspopup') === 'listbox';
              // Hidden helper inputs of dropdown widgets repeat the question but can never be filled.
              if (isFormField && el.getAttribute('aria-hidden') === 'true' && !/^(file|radio|checkbox)$/.test(type)) continue;

              let rect = el.getBoundingClientRect();
              if ((el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list') && rect.width < 60) {
                let around = el.parentElement;
                for (let i = 0; around && i < 6; i++, around = around.parentElement) {
                  const r = around.getBoundingClientRect();
                  if (r.width >= 60 && r.height >= 16) {
                    rect = r;
                    break;
                  }
                }
              }
              if ((type === 'file' || type === 'radio' || type === 'checkbox') && (rect.width < 12 || rect.height < 12)) {
                const dropzone = el.closest('label, [role="radio"], [role="checkbox"], [role="button"], button, .upload, [class*="upload" i]') || el.parentElement;
                if (dropzone) rect = dropzone.getBoundingClientRect();
              }
              const minSize = type === 'file' ? 6 : 10;
              if (rect.width < minSize || rect.height < minSize) continue;

              const isNavAnchor =
                tag === 'a' &&
                !/(apply|continue|submit|next|review|proceed)/i.test(`${el.textContent || ''} ${el.getAttribute('data-testid') || ''}`);
              // Long applications go on far below the first screen: a field is never left out for its position on the page.
              const isFormButton =
                !isNavAnchor && (type === 'submit' || /\b(submit|next|continue|review)\b/i.test((el.textContent || '').slice(0, 80)));
              const maxTop = isNavAnchor ? 1400 : isFormField || isFormButton ? 60_000 : 4200;
              if (rect.top > maxTop || rect.right < 0 || rect.left > 1280) continue;
              if (rect.bottom < -150 && !(isFormField && rect.bottom + scrolledBy(el) > 0)) continue;
              if (isNavAnchor && baseIdx + results.length >= 120) continue;

              const id = el.getAttribute('id') || '';
              const name = el.getAttribute('name') || '';
              const placeholder = el.getAttribute('placeholder') || '';
              const customCombobox = el.getAttribute('aria-haspopup') === 'listbox' && tag !== 'select';
              const roleAttr = el.getAttribute('role') || (customCombobox ? 'combobox' : '');
              const autocomplete = el.getAttribute('autocomplete') || '';
              const dataTestId = el.getAttribute('data-testid') || el.getAttribute('data-test') || '';
              const minAttr = el.getAttribute('min') || '';
              const maxAttr = el.getAttribute('max') || '';
              const cookiePanel = el.closest(
                '#onetrust-consent-sdk, #CybotCookiebotDialog, [id*="cookie" i], [class*="cookie" i], [aria-label*="cookie" i]',
              );
              const inSearchOrNavChrome = Boolean(
                (cookiePanel && !/^(BODY|HTML|MAIN|FORM)$/.test(cookiePanel.tagName)) ||
                el.closest(
                  'header, nav, footer, aside, [role="search"], form[role="search"], #jobsearch, [id*="search-form" i], [class*="SearchForm" i], [class*="WhatWhere" i], [class*="search-bar" i], .icl-SearchBar, [class*="nI-gNb-sb" i], [class*="qsb-" i], [class*="styles_filter" i], [class*="filter-section" i], [class*="filters-container" i], #filter-container, [data-ga-track*="Filter" i], [class*="JobAlert" i], [id*="jobAlert" i], [data-testid*="alert" i], [class*="newsletter" i]',
                ) ||
                  /^(q|l|k|what|where|text-input-what|text-input-where|qsb-keyword-sugg|qsb-location-sugg|experienceDD)$/i.test(
                    `${id}`.trim(),
                  ) ||
                  /^(q|l)$/i.test(`${name}`.trim()) ||
                  type === 'search' ||
                  (roleAttr === 'combobox' &&
                    /city, state|job title, keywords|select experience|enter location|enter skills/i.test(placeholder)) ||
                  (type === 'email' &&
                    Boolean(
                      el.parentElement?.closest('form, section, div') &&
                        /(job alert|be the first to see|get new .* jobs|email me new jobs|subscribe|newsletter)/i.test(
                          (el.closest('form, section')?.textContent || '').slice(0, 300),
                        ),
                    )),
              );

              const rootNode = el.getRootNode() as Document | ShadowRoot;
              const isButtonOrLink =
                !(customCombobox || roleAttr === 'combobox' || roleAttr === 'radio' || roleAttr === 'checkbox') &&
                (tag === 'button' || tag === 'a' || type === 'submit' || type === 'button' || roleAttr === 'button');
              let label = el.getAttribute('aria-label') || '';
              if (!label) {
                const labelledBy = el.getAttribute('aria-labelledby');
                if (labelledBy) {
                  label = labelledBy
                    .split(/\s+/)
                    .map((refId) => {
                      const target =
                        (rootNode && 'getElementById' in rootNode
                          ? rootNode.getElementById(refId)
                          : null) ||
                        document.getElementById(refId);
                      return target?.textContent?.trim() || '';
                    })
                    .filter(Boolean)
                    .join(' ');
                }
              }
              if (isButtonOrLink) {
                if (!label) {
                  label = (el.textContent || input.value || '').replace(/\s+/g, ' ').trim().slice(0, 110);
                }
              } else {
                if (!label && input.id) {
                  const sel = `label[for="${CSS.escape(input.id)}"]`;
                  const forLabel = rootNode?.querySelector?.(sel) || document.querySelector(sel);
                  if (forLabel) label = forLabel.textContent?.trim() || '';
                }
                const ownLabel = el.closest('label');
                if (!label && ownLabel && type !== 'file' && !/^(radio|checkbox)$/.test(type)) {
                  // <label>Resume headline <input></label>: these words name the box, a heading nearby does not.
                  const words = ownLabel.cloneNode(true) as HTMLElement;
                  words.querySelectorAll('input, select, textarea, option, button, [role="listbox"]').forEach((n) => n.remove());
                  label = (words.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 110);
                }
                if (!label) {
                  const parentField = el.closest('label, fieldset, .form-group, .field, [class*="field" i], [data-testid*="question" i]');
                  if (parentField) {
                    const innerLabel = parentField.querySelector('label, legend');
                    const near = innerLabel || /^(radio|checkbox)$/.test(type) || /^(radio|checkbox)$/.test(roleAttr) ? '' : questionNear(el);
                    if (near) {
                      label = near;
                    } else if (innerLabel && tag !== 'select') {
                      label = (innerLabel.textContent || '').trim().slice(0, 110);
                    } else if (tag === 'select') {
                      const sourceEl = (innerLabel || parentField).cloneNode(true) as HTMLElement;
                      sourceEl.querySelectorAll('select, option, optgroup').forEach((n) => n.remove());
                      label = (sourceEl.textContent || '').trim().slice(0, 110);
                    } else {
                      label = (parentField.textContent || '').trim().slice(0, 110);
                    }
                  }
                }
                if (!label) {
                  const prevSib = el.previousElementSibling;
                  if (prevSib && !prevSib.querySelector('input, select, textarea')) {
                    label = (prevSib.textContent || '').trim().slice(0, 110);
                  }
                }
                if (!label && !/^(radio|checkbox)$/.test(type)) label = questionNear(el);
                if (type === 'file' && /^(?:attach|upload|browse|choose|select|add)?(?:\s*(?:a\s+)?files?)?$/i.test(label.trim())) {
                  label = questionNear(el) || label;
                }
              }

              let groupLabel = '';
              if (type === 'radio' || type === 'checkbox' || roleAttr === 'radio' || roleAttr === 'checkbox') {
                const groupRoot = el.closest('fieldset, [role="radiogroup"], [role="group"], [data-testid*="question" i], .form-group, .field');
                if (groupRoot) {
                  const gAria = groupRoot.getAttribute('aria-label') || '';
                  const gTitle = groupRoot.querySelector('legend, h3, h4, p, [class*="label" i], [class*="question" i]')?.textContent || '';
                  groupLabel = (gAria || gTitle).replace(/\s+/g, ' ').trim().slice(0, 140);
                }
                const isOneOfSeveral =
                  Boolean(name) &&
                  (rootNode.querySelectorAll?.(`input[name="${CSS.escape(name)}"]`).length ?? 0) > 1;
                if (!groupLabel && isOneOfSeveral) groupLabel = questionNear(el);
              }

              const cleanLabel = label.replace(/\s+/g, ' ').trim();
              if (
                /\b(beecatcher|nickname_hpcsaf|honeypot|robots?\s*only|leave\s*(?:this\s*)?(?:field\s*)?blank|do\s*not\s*fill\s*(?:this|in))\b/i.test(
                  `${id} ${name} ${placeholder} ${cleanLabel}`,
                )
              ) {
                continue;
              }
              const required = Boolean(
                input.required ||
                  el.getAttribute('aria-required') === 'true' ||
                  /(?:^|\s)[\u2731\u2732\uFE61*](?:\s|$)/.test(cleanLabel) ||
                  /[\u2731\u2732\uFE61*]\s*$/.test(cleanLabel) ||
                  /(?:^|\s)[\u2731\u2732\uFE61*](?:\s|$)/.test(groupLabel) ||
                  /[\u2731\u2732\uFE61*]\s*$/.test(groupLabel),
              );
              const isChoice = type === 'checkbox' || type === 'radio' || roleAttr === 'radio' || roleAttr === 'checkbox';
              let options: Array<{ value: string; text: string }> | undefined;
              let selectedText = '';
              let valuePreview = '';
              if (tag === 'select') {
                const selectEl = el as HTMLSelectElement;
                options = Array.from(selectEl.options)
                  .slice(0, 35)
                  .map((o) => ({
                    value: (o.value || '').trim().slice(0, 80),
                    text: (o.text || '').replace(/\s+/g, ' ').trim().slice(0, 80),
                  }));
                const selOpt = selectEl.selectedOptions[0];
                selectedText = (selOpt?.text || '').replace(/\s+/g, ' ').trim();
                const isPlaceholderSel =
                  !selOpt ||
                  selOpt.disabled ||
                  !selOpt.value.trim() ||
                  /^(?:select(?:\s+an?)?(?:\s+option)?|choose(?:\s+one|\s+an?)?|please\s+select|none\s+selected|pick\s+one|-+|--.*)$/i.test(selectedText);
                valuePreview = isPlaceholderSel ? '' : selectedText.slice(0, 60);
              } else if (customCombobox || roleAttr === 'combobox') {
                const rawComboText = (
                  typeof input.value === 'string' && input.value.trim()
                    ? input.value
                    : el.textContent || ''
                )
                  .replace(/\s+/g, ' ')
                  .trim();
                const isPlaceholderCombo =
                  !rawComboText ||
                  /^(?:select(?:\s+an?)?(?:\s+option)?(?:\.\.\.)?|select\.{2,}|choose(?:\s+one|\s+an?)?|please\s+select|none\s+selected|pick\s+one|-+|--.*)$/i.test(
                    rawComboText,
                  );
                valuePreview = isPlaceholderCombo ? '' : rawComboText.slice(0, 60);
                if (!valuePreview) {
                  // react-select keeps the chosen option in a sibling element, not in the input.
                  let around = el.parentElement;
                  for (let i = 0; around && i < 5; i++, around = around.parentElement) {
                    if (around.querySelectorAll('[role="combobox"]').length > 1) break;
                    const chosen = around.querySelector('[class*="single-value" i], [class*="singleValue" i], [class*="multi-value" i], [class*="multiValue" i]');
                    if (chosen) {
                      valuePreview = (chosen.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
                      break;
                    }
                  }
                }
              } else {
                valuePreview =
                  type === 'password'
                    ? ''
                    : typeof input.value === 'string' && !isChoice
                      ? input.value.slice(0, 60)
                      : (el.closest('label')?.textContent || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
              }

              const ref = `${framePrefix}e${localIdx}`;
              el.setAttribute('data-ap-ref', ref);

              results.push({
                index: baseIdx + localIdx,
                ref,
                tag,
                type,
                role: roleAttr,
                label: cleanLabel,
                name,
                id,
                placeholder,
                autocomplete,
                dataTestId,
                required,
                checked: isChoice ? Boolean(input.checked || el.getAttribute('aria-checked') === 'true') : undefined,
                offscreen: rect.top >= window.innerHeight || rect.bottom <= 0,
                groupLabel: groupLabel || undefined,
                options,
                selectedText: selectedText || undefined,
                min: minAttr || undefined,
                max: maxAttr || undefined,
                customCombobox: customCombobox || undefined,
                valuePreview,
                text: (isButtonOrLink
                  ? el.textContent || input.value || ''
                  : el.closest('label')?.textContent || el.textContent || ''
                ).replace(/\s+/g, ' ').trim().slice(0, 60),
                inSearchOrNavChrome,
                box: {
                  x: Math.round(rect.left + ox),
                  y: Math.round(rect.top + oy),
                  width: Math.round(rect.width),
                  height: Math.round(rect.height),
                },
              });
              localIdx += 1;
            }
            return results;
          },
          {
            framePrefix: isChildFrame ? `f${fi}_` : '',
            baseIdx: allControls.length,
            maxCount: remaining,
            ox: offsetX,
            oy: offsetY,
          },
        )
        .catch(() => []);

      for (const item of scanned) {
        const sanitizedLabel =
          item.tag === 'select' && item.options?.length
            ? stripSelectOptionText(item.label, item.options)
            : item.label;
        allControls.push({
          ...item,
          label: sanitizedLabel,
          ...(isChildFrame ? { frameUrl: frame.url() } : {}),
        });
      }
    }

    return allControls;
  }

  private async runInspectPage(session: ManagedSession): Promise<void> {
    if (!session.page || session.page.isClosed()) return;
    session.status = 'working';
    session.cursor = {
      ...session.cursor,
      visible: true,
      mode: 'scanning',
      label: 'Scanning live DOM controls…',
    };
    this.emitCursor(session);
    this.emitState(session);

    const gated = await this.evaluateGateAfterAction(session);
    if (gated) return;

    await this.dismissCookieBannerIfPresent(session.page);
    const [controls, bodyText] = await Promise.all([
      this.inspectControls(session.page),
      session.page.evaluate(() => (document.body?.innerText ?? '').slice(0, 1800)).catch(() => ''),
    ]);
    session.lastControlsCount = controls.length;
    const indexed = distillControlsToDomMap(controls, 40);
    const archetype = detectPageArchetype({
      url: session.page.url() || session.currentUrl,
      title: session.pageTitle,
      bodyText,
      controls,
    });
    const inputs = controls.filter((c) => ['input', 'textarea', 'select'].includes(c.tag));
    const buttons = controls.filter((c) => c.tag === 'button' || c.type === 'submit' || /apply|search|login|next|save/i.test(c.text));

    session.status = 'ready';
    session.cursor = {
      ...session.cursor,
      visible: false,
      mode: 'idle',
      label: 'Scan complete',
      highlightBox: null,
    };
    this.emitCursor(session);
    this.pushMessage(session, {
      role: 'agent',
      kind: 'action',
      text: `Scanned ${session.currentUrl} (page type: ${archetype.replace(/_/g, ' ')}): ${inputs.length} form controls, ${buttons.length} primary actions, ${indexed.length} indexed marks.`,
      detail: indexed
        .slice(0, 8)
        .map((c) => `[#${c.id}] ${c.label || c.text || c.placeholder || c.type}`)
        .join(' · '),
    });
    this.emitState(session);
  }

  private async runSearchJobs(session: ManagedSession): Promise<JobOpening[]> {
    if (!session.page || session.page.isClosed()) return [];

    const adapter = getPlatformAdapter(session.platform);
    const role = session.requirements.targetRole.trim();
    if (!role) {
      this.pushMessage(session, {
        role: 'agent',
        kind: 'text',
        text: 'What role should I search for? Tell me a role (e.g. "search React Developer in Bengaluru").',
      });
      this.emitState(session);
      return [];
    }
    const location = session.requirements.location.trim();

    session.status = 'working';
    this.updatePlanStep(session, 'search', 'in_progress', `Searching ${role}`);
    this.emitState(session);

    const onAccountOrAuthPage = isAuthOrAccountSettingsUrl(session.page.url() || session.currentUrl);
    if (!onAccountOrAuthPage) {
      await this.dismissCookieBannerIfPresent(session.page);
    }

    this.pushMessage(session, {
      role: 'agent',
      kind: 'action',
      text: `Searching ${adapter.name} for "${role}"${location ? ` in "${location}"` : ''}…`,
    });

    const [profile, settings, existingApplications] = await Promise.all([
      this.store.getProfile(session.user),
      this.store.getEmailOutreachSettingsView(session.user.id, session.user.email),
      loadExistingApplications(this.store, session.user),
    ]);
    const result = await executeSharedPortalSearch({
      page: session.page,
      adapter,
      query: role,
      location,
      maxResults: 15,
      profile: profileForSearch(profile, role, location),
      existingApplications,
      minMatchScore: 0,
      minExpectedInrLpa: settings.minExpectedInrLpa,
      minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
      maxJobAgeDays: settings.maxJobAgeDays,
    });
    session.currentUrl = session.page.url() || session.currentUrl;
    session.pageTitle = (await session.page.title().catch(() => '')) || adapter.name;
    await this.captureFallbackFrame(session);

    session.cursor = {
      ...session.cursor,
      visible: false,
      mode: 'idle',
      label: 'Search finished',
      highlightBox: null,
    };
    this.emitCursor(session);

    if (result.blocked === 'captcha' || result.blocked === 'login' || result.blocked === 'blocked') {
      const gated = await this.evaluateGateAfterAction(session);
      if (!gated) {
        if (result.blocked === 'login') {
          session.status = 'waiting_login';
          session.pauseReason = 'login';
          session.pauseMessage = result.message;
        } else {
          session.status = 'ready';
        }
      }
      this.updatePlanStep(session, 'search', 'paused', result.blocked);
      this.pushMessage(session, { role: 'agent', kind: 'text', text: result.message });
      this.emitState(session);
      return [];
    }

    session.status = 'ready';
    const extracted = result.jobs;

    let savedJobs: JobOpening[] = [];
    if (extracted.length > 0) {
      const created = await this.store.createJobs(
        session.user,
        extracted.map((item) => ({
          platform: session.platform,
          title: item.title,
          company: item.company,
          location: item.location,
          salary: item.salary,
          recruiterContact: item.recruiterContact ?? '',
          jobUrl: item.jobUrl,
          externalId: item.externalId ?? '',
          ...fitToSave(item, item.snippet),
        })),
      );
      savedJobs = created.length > 0 ? created : await this.store.listJobs(session.user, { platform: session.platform, status: 'queued' });
      const idByUrl = new Map(savedJobs.map((j) => [j.jobUrl, j.id]));
      const toCheck = created.filter((j) => j.status === 'saved').length;
      savedJobs = savedJobs.filter((j) => j.status === 'queued');
      session.extractedCount += created.length;
      this.updatePlanStep(session, 'search', 'done', `Found ${extracted.length} openings`);
      this.pushMessage(session, {
        role: 'agent',
        kind: 'jobs',
        text: `${result.message} ${created.length - toCheck} added to your queue.${
          toCheck > 0 ? ` ${toCheck} wait for your check on the queue page, because I am not sure they fit you.` : ''
        }`,
        jobsPreview: extracted.slice(0, 5).map((item) => ({ ...item, id: idByUrl.get(item.jobUrl) })),
      });
    } else {
      this.updatePlanStep(session, 'search', 'pending', result.blocked || 'No matches');
      this.pushMessage(session, {
        role: 'agent',
        kind: 'text',
        text: result.message,
      });
    }
    this.emitState(session);
    return savedJobs;
  }

  private resolveFieldValue(
    control: AgentDomControl,
    profile: CandidateProfile,
    req: AgentRequirements,
    trainedRules: AgentTrainedAnswer[] = [],
    platform?: PlatformName,
  ): { value: string; fieldLabel: string; ruleId?: string; source?: 'profile' | 'trained'; exact?: boolean } | null {
    return resolveLegacyFieldValue(control, profile, req, trainedRules, platform);
  }

  private shouldPreservePrefilledValue(currentRaw: string, fieldLabel: string, targetValue: string): boolean {
    const cur = currentRaw.replace(/\s+/g, ' ').trim().toLowerCase();
    const target = targetValue.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!cur || !target) return false;
    if (cur === target) return true;
    if (fieldLabel === 'Location' && (cur.includes(target) || target.includes(cur))) return true;
    if (fieldLabel === 'Full Name' && (cur.includes(target) || target.includes(cur))) return true;
    if (fieldLabel === 'Phone Number') {
      const curDigits = cur.replace(/\D/g, '');
      const targetDigits = target.replace(/\D/g, '');
      if (curDigits.length >= 10 && targetDigits.length >= 10) {
        return curDigits.slice(-10) === targetDigits.slice(-10);
      }
    }
    return false;
  }

  private async readFormValidationErrors(page: Page, rawUrl: string): Promise<string[]> {
    const pb = matchAtsPlaybook(rawUrl);
    const selectors = Array.from(
      new Set([
        ...(pb?.errorBannerSelectors ?? []),
        '[role="alert"]',
        '[id$="-error"]',
        '.field-error',
        '.error-message',
      ]),
    );
    return page
      .evaluate((sels) => {
        const msgs = new Set<string>();
        const pushText = (txt: string | null | undefined) => {
          const clean = (txt || '').replace(/\s+/g, ' ').trim();
          if (clean.length >= 4 && clean.length <= 180) {
            msgs.add(clean);
          }
        };
        document.querySelectorAll('[aria-describedby]').forEach((el) => {
          const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/);
          for (const id of ids) {
            const target = id ? document.getElementById(id) : null;
            if (target && /error|invalid|required/i.test(`${id} ${target.className || ''}`)) {
              const r = target.getBoundingClientRect();
              if (r.width > 0 && r.height > 0) pushText(target.textContent);
            }
          }
        });
        for (const sel of sels) {
          try {
            document.querySelectorAll(sel).forEach((el) => {
              const r = el.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) return;
              if (el.closest('header, nav, footer, [class*="cookie" i]')) return;
              pushText(el.textContent);
            });
          } catch {
            // ignore unsupported selector
          }
        }
        return Array.from(msgs).slice(0, 6);
      }, selectors)
      .catch(() => []);
  }

  private async checkClosedPostingGate(session: ManagedSession, jobTitle?: string): Promise<boolean> {
    if (!session.page || session.page.isClosed()) return false;
    const currentUrl = session.page.url() || session.currentUrl;
    const bodySample = await session.page
      .evaluate(() => (document.body?.innerText || '').slice(0, 3500))
      .catch(() => '');
    const closedMsg = detectClosedPostingText(currentUrl, bodySample);
    if (!closedMsg) return false;

    this.pushMessage(session, {
      role: 'agent',
      kind: 'text',
      text: `Skipped "${jobTitle || 'this opening'}": ${closedMsg}`,
    });
    this.emitState(session);
    return true;
  }

  private async selectListboxOptionWithFallback(
    page: Page,
    triggerLocator: Locator | null,
    control: AgentDomControl,
    value: string,
  ): Promise<boolean> {
    const token = (value.split(',')[0] || value).trim();
    const listRefs = triggerLocator
      ? await triggerLocator
          .evaluate((el) => {
            const ids = [
              ...(el.getAttribute('aria-controls') || '').split(/\s+/),
              ...(el.getAttribute('aria-owns') || '').split(/\s+/),
            ].filter(Boolean);
            if (el.id) ids.push(`${el.id}__listbox`, `${el.id}_dropdown-results`);
            return ids;
          })
          .catch(() => [] as string[])
      : control.id
        ? [`${control.id}__listbox`, `${control.id}_dropdown-results`]
        : [];

    const scopeParts = listRefs.map(
      (id) => `[id="${id.replace(/["\\]/g, '\\$&')}"] [role="option"], [id="${id.replace(/["\\]/g, '\\$&')}"] li`,
    );
    const optionSelector = [
      ...scopeParts,
      '[role="listbox"] [role="option"]',
      '[role="menu"] [role="menuitem"]',
      'li[id^="result-selectable_"]',
      '[data-automation-id="promptOption"]',
      'ul[role="listbox"] li',
    ].join(', ');

    // A form inside an iframe (career pages with an embedded Greenhouse form) shows its options there too.
    const root = (control.frameUrl ? page.frames().find((f) => f.url() === control.frameUrl) : null) ?? page;
    const candidateList = root.locator(optionSelector);
    // Search-as-you-type lists (city, country) ask their server first.
    const isTypeAhead = control.role === 'combobox' && !control.customCombobox;
    if (!isTypeAhead) {
      await candidateList.first().waitFor({ state: 'visible', timeout: 280 }).catch(() => undefined);
    }

    // Only what the user can see: Greenhouse keeps 245 hidden phone countries in every page.
    const readOptions = () =>
      candidateList
        .evaluateAll((els) =>
          els
            .map((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
            })
            .filter(Boolean),
        )
        .catch(() => [] as string[]);
    // The list moves while the site filters it; a click in that moment lands beside the option.
    const waitForStillList = async () => {
      const startedAt = Date.now();
      for (let last = '', same = 0; same < 2; ) {
        const now = JSON.stringify(await readOptions());
        same = now === last ? same + 1 : 0;
        last = now;
        if (now === '[]') same = 0; // Still waiting for the site's answer.
        if (Date.now() - startedAt > 3000) return;
        await page.waitForTimeout(180).catch(() => undefined);
      }
    };
    if (isTypeAhead) await waitForStillList();

    const findOption = async (wanted: string): Promise<Locator | null> => {
      const texts = await readOptions();
      const lower = wanted.toLowerCase();
      let index = texts.findIndex((t) => t.toLowerCase() === lower);
      if (index < 0) index = texts.findIndex((t) => t.toLowerCase().startsWith(lower) && containsWholeWords(t, lower));
      if (index < 0) {
        const best = matchBestSelectOption(
          { ...control, options: texts.map((t) => ({ value: t, text: t })) },
          wanted,
        );
        index = best ? texts.indexOf(best.label) : -1;
      }
      if (index < 0) return null;
      // By text, not by position: the list gets shorter while the site filters it.
      return candidateList
        .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(texts[index]!)}\\s*$`), visible: true })
        .first();
    };
    const exactOpt = await findOption(value);
    const tokenOpt = !exactOpt && token && token !== value ? await findOption(token) : null;
    const normValue = value.toLowerCase();
    const normToken = token.toLowerCase();

    const readTriggerText = async (): Promise<string> => {
      if (!triggerLocator) return '';
      return triggerLocator
        .evaluate((el) => {
          const inp = el as HTMLInputElement;
          // react-select empties its input after a choice and shows the chosen text beside it.
          const chosen = el.closest('[class*="control"]')?.querySelector('[class*="single-value"], [class*="singleValue"]');
          return (typeof inp.value === 'string' && inp.value.trim() ? inp.value : el.textContent || chosen?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
        })
        .catch(() => '');
    };
    const beforeTrigger = await readTriggerText();
    /** The chosen text of a react-select style dropdown; null for other controls. Typed text is not a choice. */
    const readChosen = async (): Promise<string | null> => {
      if (!triggerLocator) return null;
      return triggerLocator
        .evaluate((el) => {
          const box = el.closest('[class*="select__control" i], [class*="-control"]');
          if (!box || el === box) return null;
          return Array.from(box.querySelectorAll('[class*="single-value" i], [class*="singleValue"], [class*="multi-value" i], [class*="multiValue"]'))
            .map((v) => v.textContent || '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        })
        .catch(() => null);
    };

    const tryClickOpt = async (optLoc: Locator | null): Promise<boolean> => {
      if (!optLoc) return false;
      const cnt = await optLoc.count().catch(() => 0);
      if (cnt <= 0) return false;
      const vis = await optLoc.isVisible().catch(() => false);
      if (!vis) return false;
      const pointerEnabled = await optLoc
        .evaluate((el) => getComputedStyle(el).pointerEvents !== 'none')
        .catch(() => true);
      if (!pointerEnabled) return false;
      const clicked = await optLoc
        .click({ timeout: 1000 })
        .then(() => true)
        .catch(() => false);
      if (!clicked) return false;
      if (!triggerLocator) return true;
      await page.waitForTimeout(35).catch(() => undefined);
      const chosen = await readChosen();
      if (chosen !== null) return chosen.length > 0;
      const afterTrigger = await readTriggerText();
      return (
        afterTrigger.includes(normValue) ||
        (Boolean(normToken) && afterTrigger.includes(normToken)) ||
        (Boolean(afterTrigger) && afterTrigger !== beforeTrigger)
      );
    };

    if (await tryClickOpt(exactOpt)) return true;
    if (await tryClickOpt(tokenOpt)) return true;
    if (isTypeAhead && triggerLocator && (exactOpt || tokenOpt) && (await readChosen()) === '') {
      await triggerLocator.click({ timeout: 800, force: true }).catch(() => undefined);
      await triggerLocator.fill('').catch(() => undefined);
      await triggerLocator.type(exactOpt ? value : token, { delay: 8 }).catch(() => undefined);
      await waitForStillList();
      if (await tryClickOpt(await findOption(exactOpt ? value : token))) return true;
    }

    // "Bengaluru, Karnataka" can give no result where "Bengaluru" does.
    if (isTypeAhead && triggerLocator && token && token !== value && !exactOpt && !tokenOpt) {
      await triggerLocator.fill('').catch(() => undefined);
      await triggerLocator.type(token, { delay: 8 }).catch(() => undefined);
      await waitForStillList();
      if (await tryClickOpt(await findOption(token))) return true;
      for (const alias of CITY_ALIASES[normToken] ?? []) {
        if (await tryClickOpt(await findOption(alias))) return true;
      }
    }

    // Keyboard ArrowDown + aria-activedescendant fallback (adapted from AIHawk menus.md)
    if (triggerLocator) {
      await triggerLocator.focus().catch(() => undefined);
    }
    for (let step = 0; step < 10; step++) {
      await page.keyboard.press('ArrowDown').catch(() => undefined);
      const activeText = await root
        .evaluate((ctrlId) => {
          const trigger =
            (ctrlId ? document.getElementById(ctrlId) : null) ||
            (document.activeElement as HTMLElement | null);
          const activeId = trigger?.getAttribute('aria-activedescendant');
          if (activeId) {
            return (document.getElementById(activeId)?.textContent || '').trim();
          }
          const sel = document.querySelector(
            '[role="option"][aria-selected="true"], [role="option"].active, li.highlighted, li[aria-selected="true"]',
          );
          return (sel?.textContent || '').trim();
        }, control.id)
        .catch(() => '');
      const cleanActive = activeText.toLowerCase();
      if (cleanActive && (containsWholeWords(cleanActive, normValue) || (normToken && containsWholeWords(cleanActive, normToken)))) {
        await page.keyboard.press('Enter').catch(() => undefined);
        return true;
      }
    }

    // No option means the answer: leave the question open for the user. Taking the first option would be a guess.
    await page.keyboard.press('Escape').catch(() => undefined);
    if (isTypeAhead && triggerLocator) {
      const onlyAcceptsOptions = await triggerLocator
        .evaluate((el) => Boolean(el.closest('[class*="select__control" i], [class*="select__input" i], [class*="-control"]')))
        .catch(() => false);
      if (onlyAcceptsOptions) await triggerLocator.fill('').catch(() => undefined);
      else return true; // A normal text box with suggestions keeps the typed text.
    }
    return false;
  }

  private async typeVerifiedInputValue(
    page: Page,
    locator: Locator | null,
    control: AgentDomControl,
    value: string,
  ): Promise<boolean> {
    if (control.tag === 'select') {
      const targetLoc =
        locator ??
        page
          .locator(
            control.id
              ? `[id="${control.id.replace(/["\\]/g, '\\$&')}"]`
              : control.name
                ? `select[name="${control.name.replace(/["\\]/g, '\\$&')}"]`
                : 'select',
          )
          .first();
      const matchedOpt = matchBestSelectOption(control, value, `${control.label} ${control.name}`);
      const resolvedVal = matchedOpt?.value ?? value;
      const pickedDirect = await targetLoc
        .selectOption(resolvedVal, { force: true, timeout: 450 })
        .then(() => true)
        .catch(() => false);
      if (!pickedDirect) {
        const fuzzyValue = await targetLoc
          .evaluate((el, target) => {
            const select = el as HTMLSelectElement;
            const normTarget = target.toLowerCase();
            const opt = Array.from(select.options).find(
              (o) =>
                o.text.trim().toLowerCase().includes(normTarget) ||
                o.value.trim().toLowerCase() === normTarget,
            );
            return opt ? opt.value : null;
          }, value)
          .catch(() => null);
        if (fuzzyValue !== null) {
          await targetLoc.selectOption(fuzzyValue, { force: true, timeout: 450 }).catch(() => undefined);
        }
      }
      await page.keyboard.press('Escape').catch(() => undefined);
      return true;
    }

    if (control.customCombobox) {
      return this.selectListboxOptionWithFallback(page, locator, control, value);
    }

    if (locator) {
      await locator.fill('').catch(() => undefined);
    } else {
      await page.keyboard.press('Control+A').catch(() => undefined);
      await page.keyboard.press('Backspace').catch(() => undefined);
    }

    if (control.type === 'date') {
      if (locator) {
        await locator.fill(value).catch(async () => {
          await page.keyboard.insertText(value).catch(() => undefined);
        });
      } else {
        await page.keyboard.insertText(value).catch(() => undefined);
      }
      return true;
    }

    if (control.role === 'combobox') {
      if (locator) {
        await locator.type(value, { delay: 8 }).catch(async () => {
          await page.keyboard.insertText(value).catch(() => undefined);
        });
      } else {
        await page.keyboard.insertText(value).catch(() => undefined);
      }
      return this.selectListboxOptionWithFallback(page, locator, control, value);
    }

    await page.keyboard.insertText(value).catch(() => undefined);
    if (locator) {
      const actual = await locator.inputValue().catch(() => value);
      if (actual !== value) {
        await locator.fill(value).catch(async () => {
          await locator
            .evaluate((el, v) => {
              const input = el as HTMLInputElement | HTMLTextAreaElement;
              const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
              if (setter) setter.call(input, v);
              else input.value = v;
              input.dispatchEvent(new Event('input', { bubbles: true }));
              input.dispatchEvent(new Event('change', { bubbles: true }));
            }, value)
            .catch(() => undefined);
        });
      }
    }
    return true;
  }

  private findNextStepControl(controls: AgentDomControl[]): AgentDomControl | undefined {
    return controls.find((c) => {
      if (c.inSearchOrNavChrome) return false;
      if (!(c.tag === 'button' || c.tag === 'a' || c.type === 'submit' || c.type === 'button')) {
        return false;
      }
      const rawText = (c.text || '').replace(/\s+/g, ' ').trim();
      const rawLabel = (c.label || '').replace(/\s+/g, ' ').trim();
      const combined = rawText || rawLabel;
      if (
        !combined ||
        /\b(submit|back|cancel|previous|filter|activate|sign\s*in|log\s*in|save\s*and\s*close|save\s*job|skip|change)\b/i.test(
          `${rawText} ${rawLabel}`,
        )
      ) {
        return false;
      }
      return /^(continue|next(?:\s+step)?|save\s*(?:&|and)\s*continue|proceed|confirm(?:\s*(?:&|and)\s*continue)?|review(?:\s+your\s+application)?|apply\s*(?:&|and)\s*continue)$/i.test(
        combined,
      );
    });
  }

  private async learnFromPendingQuestions(session: ManagedSession): Promise<string[]> {
    const pending = session.pendingQuestions ?? [];
    if (pending.length === 0 || !session.page || session.page.isClosed()) {
      session.pendingQuestions = [];
      return [];
    }

    const learned: string[] = [];
    for (const item of pending) {
      const scope = item.frameUrl
        ? session.page.frames().find((f) => f.url() === item.frameUrl) ?? session.page
        : session.page;
      let answer = '';
      if (item.type === 'radio' || item.type === 'checkbox') {
        if (item.name) {
          const checked = scope.locator(`input[name="${item.name.replace(/["\\]/g, '\\$&')}"]:checked`).first();
          if ((await checked.count().catch(() => 0)) > 0) {
            answer = await checked
              .evaluate((el) => (el.closest('label')?.textContent || (el as HTMLInputElement).value || '').replace(/\s+/g, ' ').trim())
              .catch(() => '');
          }
        }
        if (!answer) {
          const checkedByRef = scope.locator(`[data-ap-ref="${item.ref.replace(/["\\]/g, '\\$&')}"]`).first();
          const isChecked = await checkedByRef.isChecked().catch(() => false);
          if (isChecked) {
            answer = await checkedByRef
              .evaluate((el) => (el.closest('label')?.textContent || (el as HTMLInputElement).value || '').replace(/\s+/g, ' ').trim())
              .catch(() => '');
          }
        }
      } else {
        const loc = scope.locator(`[data-ap-ref="${item.ref.replace(/["\\]/g, '\\$&')}"]`).first();
        if ((await loc.count().catch(() => 0)) > 0) {
          if (item.tag === 'select') {
            answer = await loc
              .evaluate((el) => {
                const s = el as HTMLSelectElement;
                return s.selectedOptions[0]?.text?.trim() || s.value || '';
              })
              .catch(() => '');
          } else {
            answer = (await loc.inputValue().catch(() => '')).trim();
          }
        }
      }

      const normalizedCurrent = answer.replace(/\s+/g, ' ').trim();
      const normalizedPrior = (item.filledValue ?? '').replace(/\s+/g, ' ').trim();
      const wasChangedOrNew =
        normalizedCurrent.length > 0 &&
        (item.filledValue === undefined || normalizedCurrent !== normalizedPrior);

      if (wasChangedOrNew && item.questionLabel.length >= 2) {
        await this.store.upsertTrainedAnswer(session.user.id, {
          questionPattern: item.questionLabel,
          answer: normalizedCurrent,
          category: 'learned',
          matchMode: 'contains',
          platformScope: session.platform,
        });
        learned.push(`${item.questionLabel} -> ${normalizedCurrent}`);
      }
    }

    session.pendingQuestions = [];
    if (learned.length > 0) {
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `Learned ${learned.length} answer(s) for future applications: ${learned.join(' • ')}`,
      });
    }
    return learned;
  }

  private resolveRadioGroupDefault(
    opts: AgentDomControl[],
    questionKey: string,
    profile: CandidateProfile,
    req: AgentRequirements,
    trainedRules: AgentTrainedAnswer[],
    platform?: PlatformName,
  ): { desiredAnswer: string; displayLabel: string; ruleId?: string } | null {
    return resolveLegacyRadioDefault(opts, questionKey, profile, req, trainedRules, platform);
  }

  private resolveCheckboxAction(
    control: AgentDomControl,
    trainedRules: AgentTrainedAnswer[],
    platform?: PlatformName,
  ): { desiredChecked: boolean; fieldLabel: string; ruleId?: string } | null {
    return resolveLegacyCheckboxAction(control, trainedRules, platform);
  }

  private async runExternalBatchFieldFiller(
    session: ManagedSession,
    controls: AgentDomControl[],
    profile: CandidateProfile,
    trainedRules: AgentTrainedAnswer[],
  ): Promise<Map<string, { value: string; fieldLabel?: string }>> {
    const map = new Map<string, { value: string; fieldLabel?: string }>();
    try {
      const cfg = await this.store.getDecryptedAgentConfig(session.user.id);
      if (cfg.provider === 'builtin' || !cfg.apiKey) return map;

      const appControls = controls
        .filter((c) => isApplicationFormControl(c) && !(c.valuePreview || '').trim())
        .slice(0, 28);
      if (appControls.length === 0) return map;

      const answers = await answerFormFieldsWithExternalAgent({
        provider: cfg.provider,
        model: cfg.model,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        currentUrl: session.currentUrl,
        pageTitle: session.pageTitle,
        jobTitle: session.batchQueue?.activeJobTitle || session.requirements.targetRole,
        requirements: { ...session.requirements },
        profile,
        trainedRules: trainedRules.slice(0, 25).map((r) => ({
          questionPattern: r.questionPattern,
          answer: r.answer,
        })),
        fields: appControls.map((c) => ({
          ref: c.ref,
          tag: c.tag,
          type: c.type,
          role: c.role || undefined,
          label: (c.label || c.placeholder || c.name || c.id || '').slice(0, 120),
          groupLabel: c.groupLabel,
          placeholder: c.placeholder || undefined,
          required: c.required,
          options: c.options?.map((o) => o.text).filter(Boolean).slice(0, 20),
        })),
      });

      for (const ans of answers) {
        map.set(ans.ref, { value: ans.value, fieldLabel: ans.fieldLabel });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'External batch field filler failed';
      this.pushMessage(session, {
        role: 'system',
        kind: 'text',
        text: `AI form filler request failed (${msg.slice(0, 180)}). Only deterministic saved profile values will be used.`,
      });
    }
    return map;
  }

  private findUnfilledRequiredControls(
    controls: AgentDomControl[],
    isAttached: (control: AgentDomControl) => boolean,
  ): AgentDomControl[] {
    // Judged only by what the page shows now. References change every time the page is read,
    // so "I filled e12 before" says nothing about today's e12.
    const isCheckbox = (c: AgentDomControl) => c.type === 'checkbox' || c.role === 'checkbox';
    const seenGroups = new Set<string>();
    const missing: AgentDomControl[] = [];
    for (const c of controls) {
      if (!c.required || c.inSearchOrNavChrome || isAttached(c)) continue;
      if (isApplicationFormControl(c)) {
        if (!(c.valuePreview || '').trim()) missing.push(c);
        continue;
      }
      if (isCheckbox(c)) {
        // "Which languages do you speak?" with 40 boxes is one question, answered by any box.
        const sameName = c.name ? controls.filter((o) => isCheckbox(o) && o.name === c.name) : [];
        const sameQuestion = c.groupLabel ? controls.filter((o) => isCheckbox(o) && o.groupLabel === c.groupLabel) : [];
        const group = sameName.length > 1 ? sameName : sameQuestion.length > 2 ? sameQuestion : null;
        if (!group) {
          if (!c.checked) missing.push(c);
          continue;
        }
        const gk = `boxes:${sameName.length > 1 ? c.name : c.groupLabel}`;
        if (seenGroups.has(gk)) continue;
        seenGroups.add(gk);
        if (!group.some((o) => o.checked)) missing.push(c);
        continue;
      }
      if (c.type === 'radio' || c.role === 'radio') {
        const gk = (c.name || c.groupLabel || c.ref).toLowerCase();
        if (seenGroups.has(gk)) continue;
        seenGroups.add(gk);
        const anyChecked = controls.some(
          (other) =>
            (other.type === 'radio' || other.role === 'radio') &&
            (other.name || other.groupLabel || other.ref).toLowerCase() === gk &&
            other.checked === true,
        );
        if (!anyChecked) missing.push(c);
      }
    }
    return missing;
  }

  private async runFillFormDetailed(session: ManagedSession, options?: { askAi?: boolean }): Promise<{
    filledFields: string[];
    verifiedPrefilled: string[];
    missingControls: AgentDomControl[];
    missingRequired: string[];
    controls: AgentDomControl[];
  }> {
    if (!session.page || session.page.isClosed()) {
      return { filledFields: [], verifiedPrefilled: [], missingControls: [], missingRequired: [], controls: [] };
    }
    if (await this.evaluateGateAfterAction(session)) {
      return { filledFields: [], verifiedPrefilled: [], missingControls: [], missingRequired: [], controls: [] };
    }

    session.status = 'working';
    this.showJobSteps(session);
    this.updatePlanStep(session, 'fill', 'in_progress', 'Filling all fields with live cursor');
    this.emitState(session);

    const [profile, resumePath, trainedRules] = await Promise.all([
      this.store.getProfile(session.user),
      this.store.getLocalResumeForPlaywright(session.user),
      this.store.listTrainedAnswers(session.user.id),
    ]);
    const profileKnownText = serializeCandidateProfileForAgent(profile);
    const buildLegacyFacts = (
      control: AgentDomControl,
      suggested: string | null,
      tickAllowed = false,
    ): AnswerFacts => ({
      known: [
        profileKnownText,
        ...trainedRules.map((r) => r.answer),
        ...Object.values(session.requirements).filter((v) => typeof v === 'string'),
      ].join('\n'),
      replies: '',
      suggested,
      tickAllowed,
    });
    const filledReviewItems: AgentFilledReviewItem[] = [];
    let hadInexactAnswer = false;
    const recordReview = (
      label: string,
      value: string,
      source: AgentFilledReviewItem['source'],
      exact: boolean,
    ) => {
      const cleanLabel = cleanQuestionLabel(label).slice(0, 80) || 'Field';
      const cleanValue = value.replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!cleanValue) return;
      const idx = filledReviewItems.findIndex((x) => x.label.toLowerCase() === cleanLabel.toLowerCase());
      const item: AgentFilledReviewItem = { label: cleanLabel, value: cleanValue, source, exact };
      if (idx >= 0) filledReviewItems[idx] = item;
      else filledReviewItems.push(item);
      if (!exact || source === 'ai') hadInexactAnswer = true;
    };

    let controls = await this.inspectControls(session.page);
    session.lastControlsCount = controls.length;
    const filledFields: string[] = [];
    const verifiedPrefilled: string[] = [];
    const handledRefs = new Set<string>();
    const handledRadioGroups = new Set<string>();
    const uploadedResumeKeys = new Set<string>();
    const filledFieldKeys = new Map<string, string>();
    /** Dropdowns without an option that means the answer. They go to the user. */
    const unansweredKeys = new Set<string>();
    let llmAnswers = new Map<string, { value: string; fieldLabel?: string }>();
    let llmQueried = false;

    const controlKey = (c: AgentDomControl) =>
      `${c.frameUrl || ''}::${c.tag}::${c.type}::${c.id || c.name || c.label || c.ref}`;

    for (let pass = 0; pass < 4; pass++) {
      if (session.abortWork) break;
      let filledThisPass = 0;

      // 0. Upload resume file controls FIRST so ATS PDF auto-parse (Lever, iCIMS, Workable) runs before typing text inputs
      if (resumePath) {
        const currentUrl = session.page.url() || session.currentUrl;
        const playbook = matchAtsPlaybook(currentUrl);
        let uploadedAnyResume = false;
        for (const control of controls) {
          if (session.abortWork) break;
          if (control.tag !== 'input' || control.type !== 'file') continue;
          if (!isResumeUpload(control, controls)) continue;
          const rk = controlKey(control);
          if (uploadedResumeKeys.has(rk)) {
            handledRefs.add(control.ref);
            continue;
          }
          const resolved = await this.cursorClickControl(
            session,
            control,
            `Uploading ${profile.resumeFilename || 'resume.pdf'}`,
            true,
          );
          let uploaded = false;
          try {
            const safeId = control.id.replace(/["\\]/g, '\\$&');
            const locator =
              resolved.locator ??
              (control.id
                ? session.page.locator(`[id="${safeId}"]`).first()
                : session.page.locator('input[type="file"]').first());
            await locator.setInputFiles(resumePath);
            uploaded = true;
          } catch {
            for (const btnSel of playbook?.resumeButtonSelectors ?? ["[aria-labelledby*='resume' i] button"]) {
              const btnLoc = session.page.locator(btnSel).first();
              if ((await btnLoc.count().catch(() => 0)) > 0 && (await btnLoc.isVisible().catch(() => false))) {
                const chooserPromise = session.page.waitForEvent('filechooser', { timeout: 1200 }).catch(() => null);
                await btnLoc.click().catch(() => undefined);
                const chooser = await chooserPromise;
                if (chooser) {
                  await chooser.setFiles(resumePath).catch(() => undefined);
                  uploaded = true;
                  break;
                }
              }
            }
          }
          if (uploaded) {
            uploadedResumeKeys.add(rk);
            handledRefs.add(control.ref);
            filledFields.push(`Resume (${profile.resumeFilename})`);
            recordReview('Resume', profile.resumeFilename || 'resume', 'resume', true);
            uploadedAnyResume = true;
            filledThisPass += 1;
          }
        }
        if (uploadedAnyResume && playbook?.uploadResumeFirst) {
          await this.waitForSpaFormReady(session.page, 350);
          controls = await this.inspectControls(session.page);
          session.lastControlsCount = controls.length;
        }
      }

      if (!llmQueried) {
        llmQueried = true;
        llmAnswers =
          options?.askAi === false
            ? new Map<string, { value: string; fieldLabel?: string }>()
            : await this.runExternalBatchFieldFiller(session, controls, profile, trainedRules);
      }

      // 1. Fill radio / choice groups (trained Q&A, resume selection, commute/eligibility, yes/no)
      const radioGroups = new Map<string, AgentDomControl[]>();
      for (const c of controls) {
        if (c.inSearchOrNavChrome) continue;
        if (c.type === 'radio' || c.role === 'radio') {
          const gk = (c.name || c.groupLabel || c.label || c.ref).toLowerCase();
          const arr = radioGroups.get(gk) ?? [];
          arr.push(c);
          radioGroups.set(gk, arr);
        }
      }
      for (const [gk, opts] of radioGroups.entries()) {
        if (session.abortWork) break;
        if (handledRadioGroups.has(gk)) continue;
        const sample = opts[0]!;
        const questionKey = `${sample.groupLabel || ''} ${sample.name || ''} ${sample.label || ''}`.trim();
        const decision = this.resolveRadioGroupDefault(opts, questionKey, profile, session.requirements, trainedRules, session.platform);
        if (!decision?.desiredAnswer) continue;

        const { desiredAnswer, displayLabel, ruleId } = decision;
        const radioRefusal = refuseAnswer(
          sample,
          desiredAnswer,
          buildLegacyFacts(sample, desiredAnswer),
        );
        if (radioRefusal) continue;

        const alreadyChecked = opts.find((o) => o.checked);
        if (
          alreadyChecked &&
          pickChoiceOption(opts, desiredAnswer) === alreadyChecked
        ) {
          handledRadioGroups.add(gk);
          verifiedPrefilled.push(displayLabel);
          recordReview(displayLabel, desiredAnswer, 'prefilled', true);
          continue;
        }

        const targetOpt = pickChoiceOption(opts, desiredAnswer);
        if (targetOpt) {
          const resolvedOpt = await this.cursorClickControl(
            session,
            targetOpt,
            `Selecting ${displayLabel}: ${desiredAnswer}`,
            true,
          );
          if (resolvedOpt.locator) {
            const isAlreadyChecked = await resolvedOpt.locator.isChecked().catch(() => false);
            if (!isAlreadyChecked) {
              await resolvedOpt.locator.check({ force: true }).catch(async () => {
                await resolvedOpt.locator!.click({ force: true }).catch(() => undefined);
              });
            }
          }
          handledRadioGroups.add(gk);
          filledFields.push(displayLabel);
          filledThisPass += 1;
          recordReview(displayLabel, desiredAnswer, ruleId ? 'trained' : 'profile', true);
          if (ruleId) {
            void this.store.recordTrainedAnswerHit(session.user.id, ruleId);
          }
          this.scheduleFallbackFrame(session, 90);
        }
      }

      // 2. Check required / consent / terms checkboxes safely (never newsletter/marketing opt-ins)
      for (const control of controls) {
        if (session.abortWork) break;
        if (control.inSearchOrNavChrome) continue;
        if (control.type !== 'checkbox' && control.role !== 'checkbox') continue;

        const cbDecision = this.resolveCheckboxAction(control, trainedRules, session.platform);
        if (!cbDecision) continue;
        if (
          cbDecision.desiredChecked &&
          refuseAnswer(control, 'Yes', buildLegacyFacts(control, 'Yes', true))
        ) {
          continue;
        }
        if (Boolean(control.checked) === cbDecision.desiredChecked) {
          handledRefs.add(control.ref);
          if (cbDecision.desiredChecked && !filledFieldKeys.has(controlKey(control))) {
            filledFieldKeys.set(controlKey(control), 'Checked');
            verifiedPrefilled.push(cbDecision.fieldLabel);
            recordReview(cbDecision.fieldLabel, 'Checked', 'prefilled', true);
          }
          continue;
        }

        const resolvedCb = await this.cursorClickControl(
          session,
          control,
          `${cbDecision.desiredChecked ? 'Checking' : 'Unchecking'} ${cbDecision.fieldLabel}`,
          true,
        );
        if (resolvedCb.locator) {
          if (cbDecision.desiredChecked) {
            await resolvedCb.locator.check({ force: true }).catch(async () => {
              await resolvedCb.locator!.click({ force: true }).catch(() => undefined);
            });
          } else {
            await resolvedCb.locator.uncheck({ force: true }).catch(async () => {
              await resolvedCb.locator!.click({ force: true }).catch(() => undefined);
            });
          }
        }
        handledRefs.add(control.ref);
        filledFieldKeys.set(controlKey(control), cbDecision.desiredChecked ? 'Checked' : 'Unchecked');
        filledFields.push(cbDecision.fieldLabel);
        filledThisPass += 1;
        recordReview(
          cbDecision.fieldLabel,
          cbDecision.desiredChecked ? 'Checked' : 'Unchecked',
          cbDecision.ruleId ? 'trained' : 'profile',
          true,
        );
        if (cbDecision.ruleId) {
          void this.store.recordTrainedAnswerHit(session.user.id, cbDecision.ruleId);
        }
        this.scheduleFallbackFrame(session, 90);
      }

      // 3. Fill ALL application text / number / date / select / combobox fields (resumes already attached in step 0)
      for (const control of controls) {
        if (session.abortWork) break;
        if (control.tag === 'input' && control.type === 'file') continue;
        if (!isApplicationFormControl(control)) continue;

        const ck = controlKey(control);
        if (unansweredKeys.has(ck)) continue;
        if (filledFieldKeys.has(ck) && (control.valuePreview || '').trim()) {
          handledRefs.add(control.ref);
          continue;
        }

        const deterministicMatch = this.resolveFieldValue(control, profile, session.requirements, trainedRules, session.platform);
        const llmAns = llmAnswers.get(control.ref);
        const isTrainedOrStructuredProfile = Boolean(
          deterministicMatch?.ruleId ||
            (deterministicMatch &&
              [
                'Email',
                'Phone Number',
                'Full Name',
                'First Name',
                'Last Name',
                'Date of Birth',
                'Age',
                'Gender',
                'Nationality',
                'Languages',
                'Postal Code',
                'Street Address',
                'State',
                'Country',
                'Current CTC',
                'Expected CTC',
                'Notice Period',
                'Location',
                'Current Employer',
                'Education',
                'Field of Study',
                'University / College',
                'Graduation Year',
                'CGPA / Percentage',
                'Work Authorization',
                'Visa Sponsorship',
                'Commute / Relocation',
                'Work Mode',
                'Disability Status',
                'Veteran Status',
                'LinkedIn URL',
                'GitHub / Code URL',
                'Portfolio URL',
                'Achievements',
                'Skills',
              ].includes(deterministicMatch.fieldLabel)),
        );
        const match: {
          value: string;
          fieldLabel: string;
          ruleId?: string;
          source: AgentFilledReviewItem['source'];
          exact: boolean;
        } | null =
          llmAns && llmAns.value && !isTrainedOrStructuredProfile
            ? {
                value: llmAns.value,
                fieldLabel:
                  llmAns.fieldLabel ||
                  deterministicMatch?.fieldLabel ||
                  control.label ||
                  control.name ||
                  'Field',
                ruleId: deterministicMatch?.ruleId,
                source: 'ai',
                exact: false,
              }
            : deterministicMatch
              ? {
                  value: deterministicMatch.value,
                  fieldLabel: deterministicMatch.fieldLabel,
                  ruleId: deterministicMatch.ruleId,
                  source: deterministicMatch.source ?? (deterministicMatch.ruleId ? 'trained' : 'profile'),
                  exact: deterministicMatch.exact !== false,
                }
              : llmAns?.value
                ? {
                    value: llmAns.value,
                    fieldLabel: llmAns.fieldLabel || control.label || control.name || 'Field',
                    source: 'ai',
                    exact: false,
                  }
                : null;
        if (!match || !match.value) continue;

        // Step 1.7: Built-in & external-batch fillers pass through the exact same answer-guard rules as Claude.
        const refusal = refuseAnswer(
          control,
          match.value,
          buildLegacyFacts(control, deterministicMatch?.value ?? null, false),
        );
        if (refusal) continue;

        const scope =
          control.frameUrl
            ? session.page.frames().find((f) => f.url() === control.frameUrl) ?? session.page
            : session.page;
        const currentLiveVal =
          control.tag === 'select' || control.customCombobox || (control.role === 'combobox' && control.valuePreview)
            ? control.valuePreview
            : control.ref
              ? await scope
                  .locator(`[data-ap-ref="${control.ref.replace(/["\\]/g, '\\$&')}"]`)
                  .first()
                  .inputValue()
                  .catch(() => control.valuePreview)
              : control.valuePreview;

        if (this.shouldPreservePrefilledValue(currentLiveVal, match.fieldLabel, match.value)) {
          handledRefs.add(control.ref);
          filledFieldKeys.set(ck, currentLiveVal || match.value);
          if (pass === 0) {
            verifiedPrefilled.push(match.fieldLabel);
            recordReview(match.fieldLabel, currentLiveVal || match.value, 'prefilled', true);
          }
          continue;
        }

        const resolved = await this.cursorClickControl(session, control, `Filling ${match.fieldLabel}`, true);
        if (session.abortWork) break;

        session.cursor = {
          ...session.cursor,
          mode: 'typing',
          label: `Entering ${match.fieldLabel}`,
          highlightBox: resolved.box,
        };
        this.emitCursor(session);

        const entered = await this.typeVerifiedInputValue(session.page, resolved.locator, control, match.value);
        handledRefs.add(control.ref);
        if (!entered) {
          unansweredKeys.add(ck);
          continue;
        }
        filledFieldKeys.set(ck, match.value);
        filledFields.push(match.fieldLabel);
        filledThisPass += 1;
        recordReview(match.fieldLabel, match.value, match.source, match.exact);
        if (match.ruleId) {
          void this.store.recordTrainedAnswerHit(session.user.id, match.ruleId);
        }
        this.scheduleFallbackFrame(session, 90);
      }

      if (filledThisPass === 0 || session.abortWork) break;
      await session.page.waitForTimeout(80).catch(() => undefined);
      controls = await this.inspectControls(session.page);
      session.lastControlsCount = controls.length;
    }

    // Merge recorded Q&A items into session.filledReview (Step 1.8)
    const mergedReview = [...(session.filledReview ?? [])];
    for (const item of filledReviewItems) {
      const existingIdx = mergedReview.findIndex(
        (x) => x.label.toLowerCase() === item.label.toLowerCase(),
      );
      if (existingIdx >= 0) mergedReview[existingIdx] = item;
      else mergedReview.push(item);
    }
    session.filledReview = mergedReview.slice(-30);
    if (hadInexactAnswer) {
      session.lastRunHadInexactAnswer = true;
    }

    const postControls = await this.inspectControls(session.page);
    const postMissing = this.findUnfilledRequiredControls(
      postControls,
      (c) => c.type === 'file' && uploadedResumeKeys.has(controlKey(c)),
    );
    const missingRequired = postMissing
      .map((c) => (c.groupLabel || c.label || c.placeholder || c.name || 'Required field').replace(/[\u2731\u2732\uFE61*]/g, '').trim())
      .filter(Boolean);
    if (missingRequired.length > 0) {
      session.lastRunHadInexactAnswer = true;
    }

    return {
      filledFields,
      verifiedPrefilled,
      missingControls: postMissing,
      missingRequired,
      controls: postControls,
    };
  }

  private async runFillForm(session: ManagedSession, options?: { advanceSteps?: boolean }): Promise<string[]> {
    const advanceSteps = options?.advanceSteps ?? true;
    const allFilled: string[] = [];
    const allVerified: string[] = [];
    const maxSteps = advanceSteps ? 8 : 1;
    let latestControls: AgentDomControl[] = [];
    let latestMissing: string[] = [];
    const seenStepFingerprints = new Set<string>();

    for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
      if (!session.page || session.page.isClosed() || session.abortWork) break;

      const stepResult = await this.runFillFormDetailed(session);
      if (session.pauseReason || session.abortWork) return allFilled;

      allFilled.push(...stepResult.filledFields);
      allVerified.push(...stepResult.verifiedPrefilled);
      latestControls = stepResult.controls;
      latestMissing = stepResult.missingRequired;

      if (stepResult.filledFields.length > 0 || stepResult.verifiedPrefilled.length > 0) {
        this.updatePlanStep(
          session,
          'fill',
          'done',
          stepResult.filledFields.length > 0
            ? `Filled ${allFilled.length} field(s)`
            : `Verified ${allVerified.length} prefilled field(s)`,
        );
      }

      if (latestMissing.length > 0) {
        session.pendingQuestions = stepResult.missingControls.map((c) => ({
          ref: c.ref,
          frameUrl: c.frameUrl,
          questionLabel: (c.groupLabel || c.label || c.placeholder || c.name || 'Question').replace(/[\u2731\u2732\uFE61*]/g, '').trim(),
          tag: c.tag,
          type: c.type,
          name: c.name,
        }));
        session.cursor = {
          ...session.cursor,
          visible: true,
          mode: 'paused',
          label: `Needs input: ${latestMissing[0]}`,
          highlightBox: null,
        };
        session.status = 'waiting_review';
        session.pauseReason = 'review';
        session.pauseMessage = `Required field(s) need your input: ${latestMissing.join(', ')}`;
        this.updatePlanStep(session, 'review', 'paused', 'Required question needs user answer');
        this.pushMessage(session, {
          role: 'agent',
          kind: 'gate',
          text: `Paused cleanly — answer (${latestMissing.join(', ')}) on the left, then click Continue so I learn your answers and click Next.`,
        });
        this.emitCursor(session);
        this.emitState(session);
        return allFilled;
      }

      session.pendingQuestions = [];
      const submitBtn = this.findSubmitControl(latestControls);
      const nextBtn = advanceSteps && !submitBtn ? this.findNextStepControl(latestControls) : undefined;
      if (!nextBtn) break;

      const prevUrl = session.page.url();
      const fingerprint = `${prevUrl}::${latestControls
        .filter((c) => isApplicationFormControl(c))
        .map((c) => c.id || c.name || c.label)
        .join('|')}::${nextBtn.text}`;
      if (seenStepFingerprints.has(fingerprint)) break;
      seenStepFingerprints.add(fingerprint);

      if (nextBtn.type === 'submit' && session.requirements.pauseBeforeSubmit) {
        const disguisedSubmit = await this.looksLikeDisguisedSubmit(session.page, nextBtn);
        if (disguisedSubmit) {
          session.status = 'waiting_review';
          session.pauseReason = 'review';
          session.pauseMessage = `Paused before clicking "${nextBtn.text || 'Continue'}" because this step appears to be the final submit.`;
          this.updatePlanStep(session, 'review', 'paused', 'Awaiting final human review');
          this.pushMessage(session, {
            role: 'agent',
            kind: 'gate',
            text: `Paused before clicking "${nextBtn.text || 'Continue'}" — this looks like a final submission step. Review on the left and submit when ready.`,
          });
          this.emitState(session);
          return allFilled;
        }
      }

      await this.cursorClickControl(session, nextBtn, `Clicking "${nextBtn.text || 'Continue'}"`);
      const prevControlCount = latestControls.length;
      await Promise.race([
        session.page.waitForURL((u) => u.toString() !== prevUrl, { timeout: 3000 }),
        session.page.waitForFunction(
          ({ prevLen }) => document.querySelectorAll('input, select, textarea, button').length !== prevLen,
          { prevLen: prevControlCount },
          { timeout: 1100 },
        ),
        session.page.waitForTimeout(750),
      ]).catch(() => undefined);
      await this.waitForSpaFormReady(session.page, 2200);
      await this.captureFallbackFrame(session);
      if (await this.evaluateGateAfterAction(session)) {
        return allFilled;
      }

      // Check ATS validation banners (Workday errorBanner, Greenhouse <field>-error) if page did not advance
      if (session.page.url() === prevUrl) {
        const errors = await this.readFormValidationErrors(session.page, prevUrl);
        if (errors.length > 0 && stepIdx >= maxSteps - 2) {
          this.pushMessage(session, {
            role: 'agent',
            kind: 'text',
            text: `Validation alert on step: ${errors.join(' | ')}`,
          });
        }
      }
    }

    session.cursor = {
      ...session.cursor,
      visible: false,
      clicking: false,
      mode: 'idle',
      label: allFilled.length
        ? `Filled ${allFilled.length} fields`
        : allVerified.length
          ? `Verified ${allVerified.length} prefilled field(s)`
          : 'No matching fields found',
      highlightBox: null,
    };
    this.emitCursor(session);
    session.status = 'ready';

    const uniqueFilled = Array.from(new Set(allFilled));
    const uniqueVerified = Array.from(new Set(allVerified));
    if (uniqueFilled.length > 0 || uniqueVerified.length > 0) {
      this.updatePlanStep(
        session,
        'fill',
        'done',
        uniqueFilled.length > 0
          ? `Filled ${uniqueFilled.length} field(s)`
          : `Verified ${uniqueVerified.length} prefilled field(s)`,
      );
      const summaryParts: string[] = [];
      if (uniqueFilled.length > 0) {
        summaryParts.push(`Filled ${uniqueFilled.length} field(s) directly in the browser: ${uniqueFilled.join(', ')}`);
      }
      if (uniqueVerified.length > 0) {
        summaryParts.push(`verified prefilled: ${uniqueVerified.join(', ')}`);
      }
      this.pushMessage(session, {
        role: 'agent',
        kind: 'action',
        text: `${summaryParts.join('; ')}.`,
      });
    } else {
      let emptyMsg = 'No unfilled profile/application inputs were visible on this screen yet. Open an application form or Easy Apply modal on the left, then ask me to "Fill this form" again!';
      if (session.page && !session.page.isClosed()) {
        await this.dismissCookieBannerIfPresent(session.page);
        const [controls, bodyText, gate] = await Promise.all([
          this.inspectControls(session.page),
          session.page.evaluate(() => (document.body?.innerText ?? '').slice(0, 1500)).catch(() => ''),
          detectPortalGate(session.page),
        ]);
        const archetype = detectPageArchetype({
          url: session.page.url() || session.currentUrl,
          title: session.pageTitle,
          bodyText,
          controls,
          hasLoginGate: gate.kind === 'login',
          hasCaptchaGate: gate.kind === 'captcha',
        });
        if (archetype === 'login') {
          emptyMsg = 'This screen is a sign-in page — log in on the left or click "Sync Chrome" above before filling an application form.';
        } else if (archetype === 'job_listing') {
          emptyMsg = 'This is a job listing page (no open form yet). Click "Apply / Next Step" or tell me "Apply" so I click Apply and open the form first.';
        } else if (archetype === 'settings_dashboard') {
          emptyMsg = 'You are on your account/settings dashboard rather than an application form. Say "Find and apply" to search jobs automatically.';
        } else if (archetype === 'review_submit') {
          emptyMsg = 'Looks like the final review step is open with no empty fields left. Review the details on the left and submit when ready.';
        }
      }
      this.pushMessage(session, {
        role: 'agent',
        kind: 'text',
        text: emptyMsg,
      });
    }

    await this.evaluateGateAfterAction(session);
    return uniqueFilled;
  }

  private findSubmitControl(controls: AgentDomControl[]): AgentDomControl | undefined {
    const all = controls.filter((c) => isFinalSubmitControl(c));
    return all.find((c) => FINAL_SUBMIT_TEXT_RE.test(`${c.text || ''} ${c.label || ''}`)) ?? all[0];
  }

  private findApplyActionControl(controls: AgentDomControl[]): AgentDomControl | undefined {
    return controls.find((c) => {
      if (c.inSearchOrNavChrome) return false;
      if (!(c.tag === 'button' || c.tag === 'a' || c.type === 'submit' || c.type === 'button')) {
        return false;
      }
      const combined = `${c.text} ${c.label}`.trim();
      if (/\b(submit|filter|saved|applied)\b/i.test(combined)) return false;
      return /(easy\s*apply|quick\s*apply|apply\s*(?:now|with|on|for|directly|here)|^apply$)/i.test(combined);
    });
  }

  private async pauseOnSubmitIfReady(
    session: ManagedSession,
    controls?: AgentDomControl[],
  ): Promise<boolean> {
    if (!session.page || session.page.isClosed() || !session.requirements.pauseBeforeSubmit) {
      return false;
    }
    const list = controls ?? (await this.inspectControls(session.page));
    const submitBtn = this.findSubmitControl(list);
    if (!submitBtn) return false;

    if (!session.pendingQuestions || session.pendingQuestions.length === 0) {
      session.pendingQuestions = list
        .filter((c) => isApplicationFormControl(c) && (c.label || c.placeholder || c.name))
        .slice(0, 20)
        .map((c) => ({
          ref: c.ref,
          frameUrl: c.frameUrl,
          questionLabel: (c.groupLabel || c.label || c.placeholder || c.name || 'Question')
            .replace(/[\u2731\u2732\uFE61*]/g, '')
            .replace(/\s+/g, ' ')
            .trim(),
          tag: c.tag,
          type: c.type,
          name: c.name,
          filledValue: (c.selectedText || c.valuePreview || '').trim(),
        }));
    }

    const resolved = await this.resolveLiveControlBox(session.page, submitBtn);
    const adapter = getPlatformAdapter(session.platform);
    await this.moveCursorSmoothly(
      session,
      Math.round(resolved.box.x + resolved.box.width / 2),
      Math.round(resolved.box.y + resolved.box.height / 2),
      `Hovering "${submitBtn.text || 'Submit'}" for your review`,
      'paused',
      resolved.box,
    );
    session.status = 'waiting_review';
    session.pauseReason = 'review';
    session.pauseMessage = 'Form is ready. Review answers on the left and click Submit directly, or click Continue.';
    this.updatePlanStep(session, 'review', 'paused', 'Awaiting final human review');
    this.pushMessage(session, {
      role: 'agent',
      kind: 'gate',
      text: `Ready to submit on ${adapter.name}! I positioned the cursor on "${submitBtn.text || 'Submit'}". Review your answers on the left and click Submit yourself when ready.`,
    });
    this.emitState(session);
    return true;
  }

  async applyQueueJobs(
    user: AuthUser,
    platform: PlatformName,
    options: {
      jobIds: string[];
      pauseBeforeSubmit?: boolean;
      delaySeconds?: number;
    },
  ): Promise<AgentSessionSnapshot> {
    const allJobs = await this.store.listJobs(user, { platform });
    const jobMap = new Map(allJobs.map((j) => [j.id, j]));
    const orderedJobs = options.jobIds
      .map((id) => jobMap.get(id))
      .filter((j): j is JobOpening => Boolean(j));

    if (orderedJobs.length === 0) {
      throw new Error('Select at least one job opening on this platform first.');
    }

    const existing = this.sessions.get(this.sessionKey(user.id, platform));
    const hasOpenSession = Boolean(existing && existing.page && !existing.page.isClosed());
    await this.ensureSession(
      user,
      platform,
      hasOpenSession ? undefined : orderedJobs[0].jobUrl,
      { waitForLoad: true },
    );

    const session = await this.getActivePage(user, platform);
    session.queueRunEpoch += 1;
    const epoch = session.queueRunEpoch;

    if (typeof options.pauseBeforeSubmit === 'boolean') {
      session.requirements.pauseBeforeSubmit = options.pauseBeforeSubmit;
    }

    await this.cleanupParallelWorkers(session, false);
    session.parallelWorkers = new Map<string, ParallelWorkerRecord>();
    session.abortWork = false;
    session.pauseReason = null;
    session.pauseMessage = null;
    session.queueNavigatedJobId = hasOpenSession ? null : orderedJobs[0].id;
    session.status = 'working';
    session.batchQueue = {
      activeJobId: orderedJobs[0].id,
      activeJobTitle: orderedJobs[0].title,
      total: orderedJobs.length,
      completed: 0,
      pendingJobIds: orderedJobs.map((j) => j.id),
      pauseBeforeSubmit: session.requirements.pauseBeforeSubmit,
      delaySeconds: Math.min(Math.max(options.delaySeconds ?? 5, 1), 120),
      parallelWorkers: orderedJobs.map((j, i) => ({
        jobId: j.id,
        jobTitle: j.title,
        company: j.company,
        status: i < this.parallelJobs(session) ? 'applying' : 'queued',
        detail: i < this.parallelJobs(session) ? 'Launching in parallel…' : 'Queued for next wave',
        currentUrl: j.jobUrl,
      })),
    };

    const adapter = getPlatformAdapter(platform);
    this.resetPlanForJobRun(session);
    this.clearCursor(session, `Starting ${orderedJobs[0].title}`);
    this.updatePlanStep(session, 'search', 'done', `${orderedJobs.length} queued job(s) ready`);
    const parallelCount = Math.min(orderedJobs.length, this.parallelJobs(session));
    this.pushMessage(session, {
      role: 'agent',
      kind: 'action',
      text:
        parallelCount > 1
          ? `Started ${parallelCount} parallel ${adapter.name} application tabs (${orderedJobs.length} total selected) — opening and filling all ${parallelCount} simultaneously.`
          : `Started live ${adapter.name} Agent Queue for "${orderedJobs[0].title}".`,
    });
    this.emitState(session);

    void this.runBatchQueueLoop(session, epoch);
    return this.toSnapshot(session, true);
  }

  private async dismissCookieBannerIfPresent(page: Page): Promise<void> {
    await page
      .evaluate(() => {
        // Optional cookies are refused when the banner has a button for it. "Accept" is only the last way to get it off the page.
        const refuseButtons = Array.from(
          document.querySelectorAll(
            '#onetrust-reject-all-handler, #CybotCookiebotDialogBodyButtonDecline, [id*="onetrust" i] button, [id*="cookie" i] button, [class*="cookie" i] button, [class*="consent" i] button',
          ),
        ) as HTMLElement[];
        for (const btn of refuseButtons) {
          const rect = btn.getBoundingClientRect();
          if (rect.width < 12 || rect.height < 12) continue;
          if (
            /^(?:reject|decline|refuse|deny)(?:\s+(?:all|cookies|all\s+cookies|optional(?:\s+cookies)?|non[-\s]?essential(?:\s+cookies)?))?$|^(?:only|use|accept|allow)\s+(?:only\s+)?(?:strictly\s+)?(?:necessary|essential|required)(?:\s+cookies)?(?:\s+only)?$|^(?:necessary|essential)\s+(?:cookies\s+)?only$/i.test(
              (btn.innerText || '').trim(),
            )
          ) {
            btn.click();
            return;
          }
        }
        const direct = document.querySelector('#onetrust-accept-btn-handler') as HTMLElement | null;
        if (direct && direct.getBoundingClientRect().width > 10) {
          direct.click();
          return;
        }
        const candidates = Array.from(
          document.querySelectorAll(
            '#onetrust-banner-sdk button, [id*="cookie" i] button, [class*="cookie" i] button, [class*="privacy" i] button',
          ),
        ) as HTMLElement[];
        for (const btn of candidates) {
          const rect = btn.getBoundingClientRect();
          if (rect.width < 12 || rect.height < 12) continue;
          if (/\b(accept\s*all|accept\s*cookies|^accept$|allow\s*all|^got\s*it$)\b/i.test((btn.innerText || '').trim())) {
            btn.click();
            return;
          }
        }
        const fixedBars = Array.from(document.querySelectorAll('div, section')) as HTMLElement[];
        for (const bar of fixedBars) {
          if (!/we\s+use\s+cookies\s+to\s+improve/i.test((bar.innerText || '').slice(0, 220))) continue;
          const gotItBtn = Array.from(bar.querySelectorAll('button, a, [role="button"]')).find((el) =>
            /^(got\s*it|accept|accept\s*all|ok)$/i.test(((el as HTMLElement).innerText || '').trim()),
          ) as HTMLElement | undefined;
          if (gotItBtn && gotItBtn.getBoundingClientRect().width >= 12) {
            gotItBtn.click();
            return;
          }
        }
      })
      .catch(() => undefined);
  }

  private async findPortalApplyBox(
    session: ManagedSession,
    controls: AgentDomControl[],
  ): Promise<{ label: string; ref?: string; frameUrl?: string; box: AgentCursorBox } | null> {
    if (!session.page || session.page.isClosed()) return null;

    const frames = [
      session.page.mainFrame(),
      ...session.page.frames().filter((f) => {
        if (f === session.page!.mainFrame()) return false;
        const furl = f.url().toLowerCase();
        if (!furl || furl === 'about:blank') return false;
        return !/(recaptcha|hcaptcha|turnstile|challenges\.cloudflare)/i.test(furl);
      }),
    ];

    for (let fi = 0; fi < frames.length; fi++) {
      const frame = frames[fi]!;
      const isChild = frame !== session.page.mainFrame();
      const hit = await frame
        .evaluate(
          ({ refName }) => {
            const elements = Array.from(
              document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]'),
            ) as HTMLElement[];
            let best: { el: HTMLElement; score: number; label: string } | null = null;
            for (const el of elements) {
              if (el.closest('header, nav, footer')) continue;
              const style = window.getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
              const rect = el.getBoundingClientRect();
              if (rect.width < 16 || rect.height < 16) continue;

              const text = (el.innerText || el.getAttribute('aria-label') || (el as HTMLInputElement).value || '')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 60);
              const lower = text.toLowerCase();
              const id = (el.getAttribute('id') || '').toLowerCase();
              const testId = (el.getAttribute('data-testid') || '').toLowerCase();

              if (
                (el.getAttribute('type') || '').toLowerCase() === 'submit' ||
                /\b(submit|filter|saved|applied|post\s*job|employers|sign\s*in|log\s*in|create\s*account)\b/i.test(
                  lower,
                )
              ) {
                continue;
              }
              if (id.includes('filter') || id.includes('save')) continue;

              let score = 0;
              if (
                testId === 'viewjob-indeed-apply' ||
                testId === 'indeedapplybutton' ||
                id === 'indeedapplybutton'
              ) {
                score = 120;
              } else if (testId.includes('applybutton') || testId.includes('indeed-apply') || el.closest('#applyButtonLinkContainer')) {
                score = 105;
              } else if (
                /\bapply\s+with\s+indeed\b|\bapply\s+on\s+(?:company|employer(?:'s)?|career|external)\s+(?:site|website|portal|page)\b|\bapply\s+externally\b|\bexternal\s+apply\b|\bcontinue\s+to\s+(?:company|employer)\s+site\b|\beasy\s*apply\b|\bquick\s*apply\b/i.test(
                  lower,
                )
              ) {
                score = 95;
              } else if (/\bapply\s*now\b|\bcontinue\s+applying\b|\bapply\s+for\s+this\s+job\b|^apply$/i.test(lower)) {
                score = 85;
              } else if ((id.includes('apply') || testId.includes('apply')) && /\bapply\b/i.test(lower)) {
                score = 70;
              }

              if (score > 0 && (!best || score > best.score)) {
                best = { el, score, label: text || 'Apply' };
              }
            }
            if (!best) return null;
            document.querySelectorAll(`[data-ap-ref="${refName}"]`).forEach((el) => el.removeAttribute('data-ap-ref'));
            best.el.setAttribute('data-ap-ref', refName);
            const r = best.el.getBoundingClientRect();
            return {
              label: best.label,
              ref: refName,
              box: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
            };
          },
          { refName: `ap_apply_${fi}` },
        )
        .catch(() => null);

      if (hit) {
        const loc = frame.locator(`[data-ap-ref="${hit.ref}"]`).first();
        await loc.scrollIntoViewIfNeeded().catch(() => undefined);
        const freshBox = await loc.boundingBox().catch(() => null);
        return {
          label: hit.label,
          ref: hit.ref,
          ...(isChild ? { frameUrl: frame.url() } : {}),
          box: freshBox ? this.clampViewportBox(freshBox) : this.clampViewportBox(hit.box),
        };
      }
    }

    const fallbackBtn = this.findApplyActionControl(controls);
    if (fallbackBtn) {
      return {
        label: fallbackBtn.text || fallbackBtn.label || 'Apply',
        ref: fallbackBtn.ref,
        frameUrl: fallbackBtn.frameUrl,
        box: fallbackBtn.box,
      };
    }
    return null;
  }

  private async analyzeExternalCareerPage(
    page: Page,
    targetJobTitle: string,
    targetRole: string,
    targetCompany?: string,
    excludedCompany?: string,
  ): Promise<{
    matchedCta: { ref: string; label: string; matchedHeading: string; box: AgentCursorBox } | null;
    visibleOpenings: string[];
    headings: string[];
    bodyTextSample: string;
    hasMoreBelow: boolean;
  }> {
    const empty = {
      matchedCta: null,
      visibleOpenings: [],
      headings: [],
      bodyTextSample: '',
      hasMoreBelow: false,
    };
    if (page.isClosed()) return empty;

    const tokenSource = targetJobTitle.trim() ? targetJobTitle : targetRole;
    const rawTokens = tokenSource
      .toLowerCase()
      .split(/[^a-z0-9+#]+/)
      .filter((t) => t.length >= 2 && !/^(the|and|for|with|job|role|opening|at|in|full|time)$/i.test(t));
    const titleLower = targetJobTitle.trim().toLowerCase();
    const companyLower = (targetCompany || '').trim().toLowerCase();
    const excludedLower = (excludedCompany || '').trim().toLowerCase();

    const analysis = await page
      .evaluate(
        ({ tokens, exactTitle, wantCompany, skipCompany }) => {
          const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
            .map((h) => (h.textContent || '').replace(/\s+/g, ' ').trim())
            .filter((t) => t.length >= 3 && t.length <= 120)
            .slice(0, 8);
          const bodyTextSample = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 6000);
          const hasMoreBelow = window.scrollY + window.innerHeight + 80 < document.documentElement.scrollHeight;

          const visibleOpenings: string[] = [];
          const seenTitles = new Set<string>();
          let bestMatch: {
            el: HTMLElement;
            score: number;
            area: number;
            label: string;
            matchedHeading: string;
          } | null = null;

          const cardRoots = Array.from(
            document.querySelectorAll('article, section, tr, li, .card, [class*="job" i], [class*="career" i], [class*="opening" i], [class*="position" i], [class*="vacancy" i], div'),
          ) as HTMLElement[];

          for (const card of cardRoots) {
            if (card.closest('header, nav, footer')) continue;
            const rect = card.getBoundingClientRect();
            if (rect.width < 120 || rect.height < 40 || rect.top > 3600) continue;
            const text = (card.innerText || '').replace(/\s+/g, ' ').trim();
            if (text.length < 10 || text.length > 650) continue;

            // Skip wrapper containers that enclose multiple distinct job cards/headings
            if (card.querySelectorAll('h2, h3, .job-card, .card').length > 1) continue;

            const actionEls = Array.from(card.querySelectorAll('a, button, [role="button"]')) as HTMLElement[];
            if (actionEls.length === 0 || actionEls.length > 6) continue;

            const lower = text.toLowerCase();
            if (/access\s+denied|errors\.edgesuite\.net/i.test(lower)) continue;
            const genericCtaRe =
              /^(apply|apply\s*now|view\s*more|view\s*details|details|read\s*more|see\s*more|learn\s*more|open|more|show\s*more|openings?|click\s*here)$/i;
            const headingEl = card.querySelector('h1, h2, h3, h4, h5, strong');
            const fallbackAnchor = Array.from(card.querySelectorAll('a')).find(
              (a) => !genericCtaRe.test((a.textContent || '').replace(/\s+/g, ' ').trim()),
            );
            const headingText = (headingEl?.textContent || fallbackAnchor?.textContent || '')
              .replace(/\s+/g, ' ')
              .trim();

            const hasJobAction = actionEls.some((a) =>
              /\b(apply|view\s*more|view\s*details|details|read\s*more|see\s*more|openings?)\b/i.test(
                (a.innerText || a.getAttribute('aria-label') || '').trim(),
              ),
            );
            if (
              hasJobAction &&
              headingText.length >= 4 &&
              headingText.length <= 90 &&
              !genericCtaRe.test(headingText) &&
              !seenTitles.has(headingText.toLowerCase())
            ) {
              seenTitles.add(headingText.toLowerCase());
              if (visibleOpenings.length < 6) visibleOpenings.push(headingText);
            }

            let score = 0;
            if (skipCompany && lower.includes(skipCompany)) score -= 25;
            if (wantCompany && lower.includes(wantCompany)) score += 14;
            if (exactTitle && lower.includes(exactTitle)) score += 6;
            for (const tok of tokens) {
              if (lower.includes(tok)) score += tok.length >= 5 ? 2 : 1;
            }
            if (score <= 0) continue;

            // Prefer action CTA inside this matching job card; otherwise clickable card link matching tokens
            let chosenAction: HTMLElement | null = null;
            for (const a of actionEls) {
              const aText = (a.innerText || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
              const aRect = a.getBoundingClientRect();
              if (aRect.width < 14 || aRect.height < 14) continue;
              if (/\b(apply|view\s*more|view\s*details|details|read\s*more|see\s*more|open)\b/i.test(aText)) {
                chosenAction = a;
                break;
              }
              if (!chosenAction && aText.toLowerCase().includes(tokens[0] || '')) {
                chosenAction = a;
              }
            }
            const area = Math.round(rect.width * rect.height);
            if (
              chosenAction &&
              (!bestMatch || score > bestMatch.score || (score === bestMatch.score && area < bestMatch.area))
            ) {
              const ctaText = (chosenAction.innerText || chosenAction.getAttribute('aria-label') || headingText)
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 60);
              bestMatch = { el: chosenAction, score, area, label: ctaText, matchedHeading: headingText.slice(0, 80) };
            }
          }

          let matchedCta: { ref: string; label: string; matchedHeading: string; box: { x: number; y: number; width: number; height: number } } | null = null;
          if (bestMatch) {
            document.querySelectorAll('[data-ap-ref="ap_career_0"]').forEach((el) => el.removeAttribute('data-ap-ref'));
            bestMatch.el.setAttribute('data-ap-ref', 'ap_career_0');
            const r = bestMatch.el.getBoundingClientRect();
            matchedCta = {
              ref: 'ap_career_0',
              label: bestMatch.label,
              matchedHeading: bestMatch.matchedHeading,
              box: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
            };
          }

          return { matchedCta, visibleOpenings, headings, bodyTextSample, hasMoreBelow };
        },
        { tokens: rawTokens, exactTitle: titleLower, wantCompany: companyLower, skipCompany: excludedLower },
      )
      .catch(() => empty);

    if (analysis.matchedCta) {
      const loc = page.locator('[data-ap-ref="ap_career_0"]').first();
      await loc.scrollIntoViewIfNeeded().catch(() => undefined);
      const freshBox = await loc.boundingBox().catch(() => null);
      if (freshBox) {
        analysis.matchedCta.box = this.clampViewportBox(freshBox);
      }
    }
    return analysis;
  }

  private async followPopupOrNavigation(
    session: ManagedSession,
    prevUrl: string,
    popupPromise: Promise<Page | null>,
  ): Promise<void> {
    const popupPage = await popupPromise;
    if (popupPage) {
      const waitForExternalPopupReady = async (target: Page) => {
        if (target.isClosed()) return;
        const cur = target.url();
        if (!cur || cur === 'about:blank') {
          await target
            .waitForURL(
              (u) => {
                const s = u.toString();
                return Boolean(s && s !== 'about:blank');
              },
              { timeout: 6000 },
            )
            .catch(() => undefined);
        }
        await target.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => undefined);
        await this.waitForSpaFormReady(target, 4000);
      };

      if (session.isBackgroundWorker && session.parentSession) {
        session.parentSession.workerOwnedPages?.add(popupPage);
        const oldBgPage = session.page;
        await waitForExternalPopupReady(popupPage);
        session.page = popupPage;
        session.currentUrl = popupPage.url() || prevUrl;
        if (oldBgPage && !oldBgPage.isClosed()) {
          session.parentSession.workerOwnedPages?.delete(oldBgPage);
          await oldBgPage.close().catch(() => undefined);
        }
      } else {
        if (session.page !== popupPage) {
          await this.attachPageListeners(session, popupPage).catch(() => undefined);
        }
        await popupPage.bringToFront().catch(() => undefined);
        await waitForExternalPopupReady(popupPage);
        session.currentUrl = popupPage.url() || session.currentUrl;
      }
      return;
    }

    if (session.page && !session.page.isClosed()) {
      await Promise.race([
        session.page.waitForURL((u) => u.toString() !== prevUrl, { timeout: 3500 }),
        this.waitForSpaFormReady(session.page, 2500),
      ]).catch(() => undefined);
    }
  }

  private async clickPortalApplyTarget(
    session: ManagedSession,
    applyTarget: { label: string; ref?: string; frameUrl?: string; box: AgentCursorBox },
  ): Promise<boolean> {
    if (!session.page || session.page.isClosed()) return false;
    const prevUrl = session.page.url();
    const popupPromise = session.page.waitForEvent('popup', { timeout: 3500 }).catch(() => null);

    if (applyTarget.ref) {
      const fakeControl: AgentDomControl = {
        index: 0,
        ref: applyTarget.ref,
        tag: 'button',
        type: 'button',
        role: 'button',
        label: applyTarget.label,
        name: '',
        id: '',
        placeholder: '',
        autocomplete: '',
        dataTestId: '',
        required: false,
        frameUrl: applyTarget.frameUrl,
        valuePreview: '',
        text: applyTarget.label,
        box: applyTarget.box,
      };
      await this.cursorClickControl(session, fakeControl, `Clicking "${applyTarget.label}"`);
    } else {
      await this.cursorClickBox(session, applyTarget.box, `Clicking "${applyTarget.label}"`);
    }

    await this.followPopupOrNavigation(session, prevUrl, popupPromise);
    this.clearCursor(session, 'Analyzing next screen…');
    await this.captureFallbackFrame(session);
    if (session.abortWork) return false;
    return !(await this.evaluateGateAfterAction(session));
  }

  private async applyOpenJobPage(
    session: ManagedSession,
    options: {
      pauseBeforeSubmit: boolean;
      jobTitle?: string;
      company?: string;
      excludedCompany?: string;
      fromBatchQueue: boolean;
      /** The job was waiting for the user; this is what they did or answered. */
      resumedWith?: string;
    },
  ): Promise<'gated' | 'review' | 'needs_confirmation' | 'applied' | 'skipped' | 'aborted' | 'done'> {
    if (!session.page || session.page.isClosed()) return 'aborted';
    this.clearCursor(session, 'Scanning page…');
    await this.waitForApplicationFields(session.page);
    if (await this.evaluateGateAfterAction(session)) return 'gated';

    const agentCfg = await this.store.getDecryptedAgentConfig(session.user.id);
    const clickedSignatures = new Set<string>();
    const allFilledFields: string[] = [];
    let clickedApply = false;
    let scrollAttempts = 0;
    let latestVisibleOpenings: string[] = [];
    let lastAnalyzedUrl = '';

    let claudeDidIt = false;
    if (this.usesClaude(agentCfg)) {
      const job = `"${options.jobTitle || session.requirements.targetRole || 'this job'}"${options.company ? ` at ${options.company}` : ''}`;
      const result = await this.runClaudeTask(
        session,
        agentCfg,
        options.resumedWith ??
          `Apply to ${job}, which is open in the browser. Apply to this job only. ${
            options.pauseBeforeSubmit
              ? 'Fill in everything and go as far as the button that sends the application; the user checks it there.'
              : 'The user allowed you to send it. Send it only when every answer is right and no error is shown.'
          }`,
        { jobTitle: options.jobTitle, company: options.company },
      );
      if (session.abortWork || result.kind === 'stopped') return 'aborted';
      if (session.pauseReason === 'captcha' || session.pauseReason === 'login') return 'gated';
      if (session.pauseReason === 'review') return 'review';
      if (result.kind !== 'failed') {
        const text = await this.readPageText(session.page);
        if (hasApplicationConfirmationText(text)) return 'applied';
        if (result.outcome === 'job_closed') return 'skipped';
        if (session.claude?.pressedSend) return 'needs_confirmation';
        if (result.outcome === 'not_possible' || !options.pauseBeforeSubmit) return 'done';
        claudeDidIt = true;
      } else {
        // No silent change to the simple rules: the user decides how this job goes on.
        session.claude!.waiting = 'question';
        session.status = 'waiting_review';
        session.pauseReason = 'review';
        session.pauseMessage = 'I could not finish this job. Nothing was sent. Press "Continue" to try again, or skip it.';
        this.emitState(session);
        return 'review';
      }
    }

    for (let hop = 0; hop < 6 && !claudeDidIt; hop++) {
      if (!session.page || session.page.isClosed() || session.abortWork) return 'aborted';
      if (await this.evaluateGateAfterAction(session)) return 'gated';

      await this.dismissCookieBannerIfPresent(session.page);
      const currentUrl = session.page.url() || session.currentUrl;
      if (currentUrl !== lastAnalyzedUrl) {
        latestVisibleOpenings = [];
        lastAnalyzedUrl = currentUrl;
      }
      if (isAuthOrAccountSettingsUrl(currentUrl)) break;

      const controls = await this.inspectControls(session.page);
      const existingSubmit = this.findSubmitControl(controls);
      const formOpen =
        hasRealApplicationForm(controls) || Boolean(this.findNextStepControl(controls));
      if (hop === 0 && !formOpen && (await this.checkClosedPostingGate(session, options.jobTitle))) {
        return 'skipped';
      }

      // Let BYOK external AI agent assist cleanly on career portal pages (not needed inside form fill loop where runFillFormDetailed invokes it directly per step)
      if (agentCfg.provider !== 'builtin' && agentCfg.provider !== 'claude' && agentCfg.apiKey && !formOpen && hop > 0) {
        await this.tryExecuteWithExternalAgent(
          session,
          agentCfg,
          `Locate matching role/apply button for "${options.jobTitle || session.requirements.targetRole || 'this job'}"${options.company ? ` at ${options.company}` : ''}. Do NOT click unrelated roles.`,
        );
        if (session.abortWork) return 'aborted';
        if (session.pauseReason === 'captcha' || session.pauseReason === 'login') return 'gated';
        if (session.pauseReason === 'review') return 'review';
      }

      if (formOpen && !(await this.findPortalApplyBox(session, controls) && !existingSubmit && hop === 0)) {
        const filled = await this.runFillForm(session);
        allFilledFields.push(...filled);
        if (session.abortWork) return 'aborted';
        if (session.pauseReason === 'captcha' || session.pauseReason === 'login') return 'gated';
        if (session.pauseReason === 'review') return 'review';

        if (options.pauseBeforeSubmit && (await this.pauseOnSubmitIfReady(session))) {
          return 'review';
        }
        break;
      }

      const overview =
        !formOpen && (options.company || options.excludedCompany || options.jobTitle)
          ? await this.analyzeExternalCareerPage(
              session.page,
              options.jobTitle || session.requirements.targetRole,
              session.requirements.targetRole,
              options.company,
              options.excludedCompany,
            )
          : null;

      if (overview?.matchedCta && (options.company || options.excludedCompany || overview.visibleOpenings.length >= 2)) {
        const careerSig = `${currentUrl}::career::${overview.matchedCta.matchedHeading}::${overview.matchedCta.label}`;
        if (!clickedSignatures.has(careerSig)) {
          clickedSignatures.add(careerSig);
          latestVisibleOpenings = overview.visibleOpenings;
          this.pushMessage(session, {
            role: 'agent',
            kind: 'action',
            text: `Found matching opening "${overview.matchedCta.matchedHeading}" — clicking "${overview.matchedCta.label}"…`,
          });
          const prevUrl = session.page.url();
          const popupPromise = session.page.waitForEvent('popup', { timeout: 3500 }).catch(() => null);
          await this.cursorClickControl(
            session,
            {
              index: 0,
              ref: overview.matchedCta.ref,
              tag: 'a',
              type: 'button',
              role: 'button',
              label: overview.matchedCta.label,
              name: '',
              id: '',
              placeholder: '',
              autocomplete: '',
              dataTestId: '',
              required: false,
              valuePreview: '',
              text: overview.matchedCta.label,
              box: overview.matchedCta.box,
            },
            `Opening "${overview.matchedCta.matchedHeading}"`,
          );
          await this.followPopupOrNavigation(session, prevUrl, popupPromise);
          this.clearCursor(session, 'Inspecting opened role…');
          await this.captureFallbackFrame(session);
          clickedApply = true;
          continue;
        }
      }

      const applyTarget = await this.findPortalApplyBox(session, controls);
      const sig = applyTarget ? `${currentUrl}::${applyTarget.label}` : '';
      if (applyTarget && !clickedSignatures.has(sig)) {
        clickedSignatures.add(sig);
        const ok = await this.clickPortalApplyTarget(session, applyTarget);
        if (session.abortWork) return 'aborted';
        if (!ok) return 'gated';
        clickedApply = true;
        continue;
      }

      // On external company career portals (e.g. careers.php), search for matching role card / View More / Apply CTA
      const fallbackOverview =
        overview ??
        (await this.analyzeExternalCareerPage(
          session.page,
          options.jobTitle || session.requirements.targetRole,
          session.requirements.targetRole,
          options.company,
          options.excludedCompany,
        ));
      latestVisibleOpenings = fallbackOverview.visibleOpenings;

      if (fallbackOverview.matchedCta) {
        const careerSig = `${currentUrl}::career::${fallbackOverview.matchedCta.matchedHeading}::${fallbackOverview.matchedCta.label}`;
        if (!clickedSignatures.has(careerSig)) {
          clickedSignatures.add(careerSig);
          this.pushMessage(session, {
            role: 'agent',
            kind: 'action',
            text: `Found matching opening "${fallbackOverview.matchedCta.matchedHeading}" — clicking "${fallbackOverview.matchedCta.label}"…`,
          });
          const prevUrl = session.page.url();
          const popupPromise = session.page.waitForEvent('popup', { timeout: 3500 }).catch(() => null);
          await this.cursorClickControl(
            session,
            {
              index: 0,
              ref: fallbackOverview.matchedCta.ref,
              tag: 'a',
              type: 'button',
              role: 'button',
              label: fallbackOverview.matchedCta.label,
              name: '',
              id: '',
              placeholder: '',
              autocomplete: '',
              dataTestId: '',
              required: false,
              valuePreview: '',
              text: fallbackOverview.matchedCta.label,
              box: fallbackOverview.matchedCta.box,
            },
            `Opening "${fallbackOverview.matchedCta.matchedHeading}"`,
          );
          await this.followPopupOrNavigation(session, prevUrl, popupPromise);
          this.clearCursor(session, 'Inspecting opened role…');
          await this.captureFallbackFrame(session);
          clickedApply = true;
          continue;
        }
      }

      if (fallbackOverview.hasMoreBelow && scrollAttempts < 2) {
        scrollAttempts += 1;
        await session.page.mouse.wheel(0, 620).catch(() => undefined);
        await session.page.waitForTimeout(260);
        await this.captureFallbackFrame(session);
        continue;
      }

      break;
    }

    if (!session.page || session.page.isClosed()) return 'aborted';
    this.clearCursor(session, 'Waiting for your review');

    if (options.pauseBeforeSubmit) {
      if (await this.pauseOnSubmitIfReady(session)) {
        return 'review';
      }

      const bodyText = await session.page.evaluate(() => document.body?.innerText || '').catch(() => '');
      if (hasApplicationConfirmationText(bodyText)) {
        return 'applied';
      }

      if (options.fromBatchQueue) {
        let host = '';
        try {
          host = new URL(session.page.url() || session.currentUrl).hostname.replace(/^www\./, '');
        } catch {
          host = '';
        }
        const openingNote =
          latestVisibleOpenings.length > 0
            ? ` (visible roles on ${host || 'page'}: ${latestVisibleOpenings.slice(0, 4).join(', ')})`
            : '';
        session.status = 'waiting_review';
        session.pauseReason = 'review';
        session.pauseMessage = `Review "${options.jobTitle || 'this opening'}" on the left${openingNote}, finish any external form or submit, then click Continue.`;
        this.updatePlanStep(session, 'review', 'paused', 'Awaiting human confirmation');
        this.pushMessage(session, {
          role: 'agent',
          kind: 'gate',
          text:
            allFilledFields.length > 0
              ? `Filled ${allFilledFields.length} field(s) for "${options.jobTitle || 'this job'}". Review on the left, submit if needed, then click Continue for the next job.`
              : latestVisibleOpenings.length > 0
                ? `Redirected to ${host || 'company careers'} — saw ${latestVisibleOpenings.slice(0, 4).join(', ')} without a matching "${options.jobTitle || 'target'}" form. Open or confirm the role on the left, then click Continue.`
                : `Opened "${options.jobTitle || 'this job'}" on the left. Complete/confirm the portal apply step there, then click Continue.`,
        });
        this.emitState(session);
        return 'review';
      }
      return 'done';
    }

    const postControls = await this.inspectControls(session.page);
    const submitBtn = this.findSubmitControl(postControls);
    if (submitBtn) {
      // Step 1.9: Never auto-submit when any answer was inexact / AI-generated or required fields remained missing.
      if (session.lastRunHadInexactAnswer) {
        session.status = 'waiting_review';
        session.pauseReason = 'review';
        session.pauseMessage =
          'Stopped before sending because one or more answers were not exact matches from your profile or trained answers. Check the list below and submit manually if everything looks right.';
        this.updatePlanStep(session, 'review', 'paused', 'Check non-exact answers before sending');
        this.pushMessage(session, {
          role: 'agent',
          kind: 'gate',
          text: 'Stopped automatic send because some answers were not exact profile/trained matches. Review every answer on the left, then submit yourself if correct.',
        });
        this.emitState(session);
        return 'review';
      }
      await this.cursorClickControl(session, submitBtn, `Submitting "${options.jobTitle || 'application'}"`);
      await session.page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => undefined);
      await session.page.waitForTimeout(800);
      await this.captureFallbackFrame(session);
      if (await this.evaluateGateAfterAction(session)) return 'gated';
    }
    const postSubmitText = await session.page.evaluate(() => document.body?.innerText || '').catch(() => '');
    this.clearCursor(session, 'Complete');
    if (hasApplicationConfirmationText(postSubmitText)) return 'applied';
    return clickedApply || submitBtn ? 'needs_confirmation' : 'done';
  }

  private createWorkerSession(
    root: ManagedSession,
    job: JobOpening,
    page: Page,
  ): ManagedSession {
    const adapter = getPlatformAdapter(root.platform);
    return {
      key: `${root.key}::w::${job.id}`,
      user: root.user,
      platform: root.platform,
      activeProvider: root.activeProvider,
      activeModel: root.activeModel,
      context: root.context,
      page,
      cdp: null,
      emitter: new EventEmitter(),
      subscriberCount: 0,
      status: 'working',
      currentUrl: job.jobUrl,
      pageTitle: job.title,
      historyBackStack: [],
      historyForwardStack: [],
      sessionSaved: root.sessionSaved,
      sawAuthPage: false,
      pauseReason: null,
      pauseMessage: null,
      cursor: {
        visible: false,
        x: VIEWPORT_WIDTH / 2,
        y: VIEWPORT_HEIGHT / 2,
        clicking: false,
        mode: 'idle',
        label: `Opening ${job.title}`,
        highlightBox: null,
      },
      requirements: { ...root.requirements },
      plan: buildInitialPlan(adapter.name).map((s) =>
        s.id === 'login' || s.id === 'search' ? { ...s, status: 'done' } : s,
      ),
      messages: [],
      lastControlsCount: 0,
      extractedCount: 0,
      batchQueue: { ...root.batchQueue! },
      queueRunEpoch: root.queueRunEpoch,
      queueNavigatedJobId: job.id,
      latestFrame: null,
      lastFrameAt: 0,
      fallbackTimer: null,
      fallbackInFlight: false,
      inputQueue: Promise.resolve(),
      abortWork: false,
      idleTimer: null,
      pendingQuestions: [],
      isBackgroundWorker: true,
      parentSession: root,
      workerJobId: job.id,
    };
  }

  private publishParallelWorkerList(session: ManagedSession): void {
    if (!session.batchQueue || !session.parallelWorkers || session.parallelWorkers.size === 0) return;
    session.batchQueue.parallelWorkers = Array.from(session.parallelWorkers.values()).map((r) => ({
      jobId: r.job.id,
      jobTitle: r.job.title,
      company: r.job.company,
      status: r.status,
      detail: r.detail,
      currentUrl: r.workerSession.page?.url() || r.workerSession.currentUrl,
    }));
  }

  private snapshotActiveJobIntoWorker(session: ManagedSession): void {
    const activeId = session.batchQueue?.activeJobId;
    if (!activeId || !session.parallelWorkers) return;
    const rec = session.parallelWorkers.get(activeId);
    if (!rec) return;
    rec.workerSession.page = session.page;
    rec.workerSession.currentUrl = session.page?.url() || session.currentUrl;
    rec.workerSession.pageTitle = session.pageTitle;
    rec.workerSession.status = session.status;
    rec.workerSession.pauseReason = session.pauseReason;
    rec.workerSession.pauseMessage = session.pauseMessage;
    rec.workerSession.cursor = { ...session.cursor };
    rec.workerSession.plan = session.plan.map((p) => ({ ...p }));
    rec.workerSession.pendingQuestions = session.pendingQuestions ? [...session.pendingQuestions] : [];
    rec.workerSession.claude = session.claude;
  }

  private async attachWorkerPageOnly(session: ManagedSession, targetPage: Page | null): Promise<void> {
    if (!targetPage || targetPage.isClosed() || session.page === targetPage) return;
    await withTimeout(this.attachPageListeners(session, targetPage), 2500).catch(() => undefined);
    this.scheduleFallbackFrame(session, 120);
  }

  private async switchViewportToWorker(
    session: ManagedSession,
    rec: ParallelWorkerRecord,
  ): Promise<void> {
    if (!session.batchQueue) return;
    const targetPage = rec.workerSession.page;
    await this.attachWorkerPageOnly(session, targetPage);

    session.batchQueue.activeJobId = rec.job.id;
    session.batchQueue.activeJobTitle = rec.job.title;
    try {
      session.currentUrl = rec.workerSession.page?.url() || rec.workerSession.currentUrl;
    } catch {
      session.currentUrl = rec.workerSession.currentUrl;
    }
    session.pageTitle = rec.workerSession.pageTitle || rec.job.title;
    session.cursor = { ...rec.workerSession.cursor };
    session.plan = rec.workerSession.plan.map((p) => ({ ...p }));
    session.pauseReason = rec.workerSession.pauseReason;
    session.pauseMessage = rec.workerSession.pauseMessage;
    session.pendingQuestions = rec.workerSession.pendingQuestions
      ? [...rec.workerSession.pendingQuestions]
      : [];
    session.claude = rec.workerSession.claude;
    session.status =
      rec.workerSession.pauseReason === 'captcha'
        ? 'waiting_captcha'
        : rec.workerSession.pauseReason === 'login'
          ? 'waiting_login'
          : rec.workerSession.pauseReason === 'review'
            ? 'waiting_review'
            : 'ready';

    if (!rec.messagesMerged && rec.workerSession.messages.length > 0) {
      rec.messagesMerged = true;
      for (const m of rec.workerSession.messages.slice(-8)) {
        session.messages.push(m);
      }
      if (session.messages.length > 100) {
        session.messages = session.messages.slice(-80);
      }
    }

    this.publishParallelWorkerList(session);
    this.emitCursor(session);
    this.emitState(session);
  }

  private async cleanupParallelWorkers(session: ManagedSession, keepActivePage: boolean): Promise<void> {
    const pagesToClose = Array.from(session.workerOwnedPages ?? []);
    session.workerOwnedPages?.clear();
    if (session.parallelWorkers) {
      session.parallelWorkers.clear();
    }
    for (const p of pagesToClose) {
      if (keepActivePage && session.page === p) continue;
      if (!p.isClosed() && session.page !== p) {
        await p.close().catch(() => undefined);
      }
    }
  }

  private async executeBackgroundWorker(
    rootSession: ManagedSession,
    rec: ParallelWorkerRecord,
    epoch: number,
  ): Promise<void> {
    const ws = rec.workerSession;
    const job = rec.job;
    const isStale = () =>
      rootSession.abortWork ||
      ws.abortWork ||
      rootSession.queueRunEpoch !== epoch ||
      !ws.page ||
      ws.page.isClosed() ||
      !rootSession.batchQueue;

    try {
      rec.status = 'applying';
      rec.detail = 'Opening & filling in parallel…';
      await this.store.updateJob(rootSession.user, job.id, {
        status: 'applying',
        notes: 'Running in parallel inside Live Browser + Agent Studio…',
      });
      this.syncWorkerStatusIntoRoot(ws);

      if (isStale()) return;
      await ws.page!.goto(job.jobUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await ws.page!.waitForTimeout(350);
      if (isStale()) return;

      const outcome = await this.applyOpenJobPage(ws, {
        pauseBeforeSubmit: Boolean(rootSession.batchQueue?.pauseBeforeSubmit),
        jobTitle: job.title,
        company: job.company,
        fromBatchQueue: true,
      });
      if (isStale()) return;

      rec.outcome = outcome;
      rec.settled = true;

      if (outcome === 'gated') {
        rec.status = ws.pauseReason === 'captcha' ? 'waiting_captcha' : 'waiting_login';
        rec.detail = ws.pauseReason === 'captcha' ? 'CAPTCHA needed' : 'Login needed';
        await this.store.updateJob(rootSession.user, job.id, {
          status: rec.status,
          notes: ws.pauseMessage ?? 'Waiting for human verification in Live Agent Studio.',
        });
        this.syncWorkerStatusIntoRoot(ws);
        if (rootSession.batchQueue?.activeJobId === job.id && rootSession.queueRunEpoch === epoch && !rootSession.abortWork) {
          await this.switchViewportToWorker(rootSession, rec).catch(() => undefined);
        }
        return;
      }

      if (outcome === 'review') {
        rec.status = 'waiting_review';
        rec.detail = 'Filled & ready for review';
        await this.store.updateJob(rootSession.user, job.id, {
          status: 'waiting_review',
          notes: ws.pauseMessage ?? 'Ready in Agent Studio — review & submit on left.',
        });
        this.syncWorkerStatusIntoRoot(ws);
        if (rootSession.batchQueue?.activeJobId === job.id && rootSession.queueRunEpoch === epoch && !rootSession.abortWork) {
          await this.switchViewportToWorker(rootSession, rec).catch(() => undefined);
        }
        return;
      }

      if (outcome === 'skipped') {
        rec.status = 'skipped';
        rec.detail = 'Posting closed or expired';
        await this.store.updateJob(rootSession.user, job.id, {
          status: 'skipped',
          notes: 'Skipped automatically because this posting appears closed or expired.',
        });
      } else if (outcome === 'done') {
        rec.status = 'failed';
        rec.detail = 'No matching application form or Apply CTA found';
        await this.store.updateJob(rootSession.user, job.id, {
          status: 'failed',
          notes: 'Opened page in Live Agent Studio, but no matching application form or Apply button was found.',
        });
      } else if (outcome === 'needs_confirmation') {
        rec.status = 'needs_confirmation';
        rec.detail = 'Submitted — awaiting page or user confirmation';
        await this.store.updateJob(rootSession.user, job.id, {
          status: 'needs_confirmation',
          notes: 'Clicked Apply/Submit, but no confirmation message was verified on page. Please confirm.',
        });
      } else {
        rec.status = 'applied';
        rec.detail = 'Applied cleanly in parallel (confirmed)';
        await this.store.updateJob(rootSession.user, job.id, {
          status: 'applied',
          notes: 'Applied with on-page confirmation via Live Browser + Agent Studio.',
        });
      }
      if (rootSession.batchQueue && rootSession.queueRunEpoch === epoch) {
        rootSession.batchQueue.pendingJobIds = rootSession.batchQueue.pendingJobIds.filter((id) => id !== job.id);
        rootSession.batchQueue.completed += 1;
      }
      if (ws.page && !ws.page.isClosed() && rootSession.page !== ws.page) {
        rootSession.workerOwnedPages?.delete(ws.page);
        await ws.page.close().catch(() => undefined);
      }
      this.syncWorkerStatusIntoRoot(ws);
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 200) : 'Unable to process opening';
      rec.outcome = 'failed';
      rec.status = 'failed';
      rec.detail = msg;
      rec.settled = true;
      await this.store
        .updateJob(rootSession.user, job.id, { status: 'failed', notes: msg })
        .catch(() => undefined);
      if (rootSession.batchQueue && rootSession.queueRunEpoch === epoch) {
        rootSession.batchQueue.pendingJobIds = rootSession.batchQueue.pendingJobIds.filter((id) => id !== job.id);
        rootSession.batchQueue.completed += 1;
      }
      if (ws.page && !ws.page.isClosed() && rootSession.page !== ws.page) {
        rootSession.workerOwnedPages?.delete(ws.page);
        await ws.page.close().catch(() => undefined);
      }
      this.syncWorkerStatusIntoRoot(ws);
    }
  }

  private async advanceOrResumeBatchQueue(session: ManagedSession, epoch: number): Promise<void> {
    const isStale = () =>
      session.abortWork ||
      session.queueRunEpoch !== epoch ||
      !session.batchQueue;

    if (isStale() || !session.batchQueue) return;

    try {
      while (!isStale() && session.batchQueue && session.batchQueue.pendingJobIds.length > 0) {
        const nextId = session.batchQueue.pendingJobIds[0]!;
        const existingRec = session.parallelWorkers?.get(nextId);
        if (!existingRec) {
          await this.runBatchQueueLoop(session, epoch);
          return;
        }

        if (!existingRec.settled && existingRec.promise) {
          await this.attachWorkerPageOnly(session, existingRec.workerSession.page);
          session.batchQueue.activeJobId = existingRec.job.id;
          session.batchQueue.activeJobTitle = existingRec.job.title;
          this.emitState(session);
          await existingRec.promise;
          if (isStale()) return;
        }

        if (existingRec.outcome === 'review' || existingRec.outcome === 'gated') {
          await this.switchViewportToWorker(session, existingRec);
          return;
        }

        // Already completed/failed in background while focusing earlier jobs
        session.batchQueue.pendingJobIds = session.batchQueue.pendingJobIds.filter((id) => id !== nextId);
        this.publishParallelWorkerList(session);
      }

      if (!isStale() && session.batchQueue && session.batchQueue.pendingJobIds.length === 0) {
        const doneCount = session.batchQueue.completed;
        await this.saveSession(session.user, session.platform).catch(() => undefined);
        await this.cleanupParallelWorkers(session, false);
        session.batchQueue = null;
        session.status = 'ready';
        session.cursor = {
          ...session.cursor,
          visible: false,
          mode: 'idle',
          label: `Finished ${doneCount} queued job(s)`,
          highlightBox: null,
        };
        this.updatePlanStep(session, 'review', 'done', `Completed ${doneCount} queued application(s)`);
        this.pushMessage(session, {
          role: 'agent',
          kind: 'action',
          text: `Finished applying to all ${doneCount} queued job opening(s) in parallel.`,
        });
        this.emitCursor(session);
        this.emitState(session);
      }
    } catch (err) {
      console.error('[ApplyPilot advanceOrResumeBatchQueue]', err);
      if (!isStale()) {
        session.status = 'ready';
        this.emitState(session);
      }
    }
  }

  private async runBatchQueueLoop(session: ManagedSession, epoch: number): Promise<void> {
    const isStale = () =>
      session.abortWork ||
      session.queueRunEpoch !== epoch ||
      !session.page ||
      session.page.isClosed() ||
      !session.batchQueue;

    try {
      while (!isStale() && session.batchQueue && session.batchQueue.pendingJobIds.length > 0) {
        const waveIds = session.batchQueue.pendingJobIds.slice(0, this.parallelJobs(session));
        const jobs = await this.store.listJobs(session.user, { platform: session.platform });
        const jobMap = new Map(jobs.map((j) => [j.id, j]));
        const waveJobs = waveIds
          .map((id) => jobMap.get(id))
          .filter((j): j is JobOpening => Boolean(j));

        if (waveJobs.length === 0) {
          session.batchQueue.pendingJobIds.splice(0, waveIds.length);
          continue;
        }

        await this.syncProfileIntoSession(session);
        if (!session.parallelWorkers) {
          session.parallelWorkers = new Map<string, ParallelWorkerRecord>();
        }

        const primaryJob = waveJobs[0]!;
        const primaryWorkerSession = this.createWorkerSession(session, primaryJob, session.page!);
        primaryWorkerSession.isBackgroundWorker = false;
        const primaryRec: ParallelWorkerRecord = {
          job: primaryJob,
          workerSession: primaryWorkerSession,
          outcome: null,
          status: 'applying',
          detail: 'Running live on primary tab…',
          settled: false,
          messagesMerged: true,
        };
        session.parallelWorkers.set(primaryJob.id, primaryRec);

        // Open background tabs concurrently BEFORE running the primary job so all up-to-10 tabs apply truly in parallel!
        const bgJobs = waveJobs.slice(1);
        const bgRecords: ParallelWorkerRecord[] = [];
        if (bgJobs.length > 0 && session.context) {
          session.pendingBackgroundPages = (session.pendingBackgroundPages ?? 0) + bgJobs.length;
          try {
            const pageResults = await Promise.allSettled(bgJobs.map(() => session.context!.newPage()));
            for (let i = 0; i < bgJobs.length; i++) {
              const bgJob = bgJobs[i]!;
              const settled = pageResults[i]!;
              if (settled.status !== 'fulfilled') {
                await this.store
                  .updateJob(session.user, bgJob.id, {
                    status: 'queued',
                    notes: 'Tab creation deferred under browser memory pressure; retry next wave.',
                  })
                  .catch(() => undefined);
                continue;
              }
              const bgPage = settled.value;
              session.workerOwnedPages?.add(bgPage);
              const ws = this.createWorkerSession(session, bgJob, bgPage);
              const rec: ParallelWorkerRecord = {
                job: bgJob,
                workerSession: ws,
                outcome: null,
                status: 'applying',
                detail: 'Launching in parallel…',
                settled: false,
                messagesMerged: false,
              };
              session.parallelWorkers.set(bgJob.id, rec);
              bgRecords.push(rec);
            }
          } finally {
            session.pendingBackgroundPages = 0;
          }

          for (const rec of bgRecords) {
            rec.promise = this.executeBackgroundWorker(session, rec, epoch);
          }
        }

        session.batchQueue.activeJobId = primaryJob.id;
        session.batchQueue.activeJobTitle = primaryJob.title;
        session.status = 'working';
        this.resetPlanForJobRun(session);
        this.clearCursor(session, `Opening ${primaryJob.title}`);
        await this.store.updateJob(session.user, primaryJob.id, {
          status: 'applying',
          notes:
            waveJobs.length > 1
              ? `Running in parallel (${waveJobs.length} tabs active)…`
              : 'Running inside Live Browser + Agent Studio…',
        });
        this.publishParallelWorkerList(session);
        this.pushMessage(session, {
          role: 'agent',
          kind: 'action',
          text:
            waveJobs.length > 1
              ? `Applying to ${waveJobs.length} jobs in parallel (watching "${primaryJob.title}" live on the left)…`
              : `Opening "${primaryJob.title}"${primaryJob.company ? ` at ${primaryJob.company}` : ''} (${session.batchQueue.completed + 1}/${session.batchQueue.total})…`,
        });
        this.emitState(session);

        try {
          const currentPageUrl = session.page?.url() || session.currentUrl;
          if (session.queueNavigatedJobId !== primaryJob.id && currentPageUrl !== primaryJob.jobUrl) {
            await session.page!.goto(primaryJob.jobUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
            await session.page!.waitForTimeout(450);
            await this.captureFallbackFrame(session);
          }
          session.queueNavigatedJobId = primaryJob.id;
          session.claude = undefined;
          if (isStale()) break;

          const outcome = await this.applyOpenJobPage(session, {
            pauseBeforeSubmit: session.batchQueue.pauseBeforeSubmit,
            jobTitle: primaryJob.title,
            company: primaryJob.company,
            fromBatchQueue: true,
          });
          if (isStale()) break;

          primaryRec.outcome = outcome;
          primaryRec.settled = true;

          if (outcome === 'gated') {
            const gateStatus = session.pauseReason === 'captcha' ? 'waiting_captcha' : 'waiting_login';
            primaryRec.status = gateStatus;
            primaryRec.detail = gateStatus === 'waiting_captcha' ? 'CAPTCHA needed' : 'Login needed';
            await this.store.updateJob(session.user, primaryJob.id, {
              status: gateStatus,
              notes: session.pauseMessage ?? 'Waiting for human verification in Live Agent Studio.',
            });
            this.snapshotActiveJobIntoWorker(session);
            this.publishParallelWorkerList(session);
            this.emitState(session);
            return;
          }

          if (outcome === 'review') {
            primaryRec.status = 'waiting_review';
            primaryRec.detail = 'Filled & ready for review';
            await this.store.updateJob(session.user, primaryJob.id, {
              status: 'waiting_review',
              notes: session.pauseMessage ?? 'Ready in Agent Studio — review & submit on left.',
            });
            this.snapshotActiveJobIntoWorker(session);
            this.publishParallelWorkerList(session);
            this.emitState(session);
            return;
          }

          if (outcome === 'skipped') {
            primaryRec.status = 'skipped';
            primaryRec.detail = 'Posting closed or expired';
            await this.store.updateJob(session.user, primaryJob.id, {
              status: 'skipped',
              notes: 'Skipped automatically because this posting appears closed or expired.',
            });
          } else if (outcome === 'done') {
            primaryRec.status = 'failed';
            primaryRec.detail = 'No matching application form or Apply CTA found';
            await this.store.updateJob(session.user, primaryJob.id, {
              status: 'failed',
              notes: 'Opened page in Live Agent Studio, but no matching application form or Apply button was found.',
            });
          } else if (outcome === 'needs_confirmation') {
            primaryRec.status = 'needs_confirmation';
            primaryRec.detail = 'Submitted — awaiting confirmation';
            await this.store.updateJob(session.user, primaryJob.id, {
              status: 'needs_confirmation',
              notes: 'Clicked Apply/Submit, but no confirmation message was verified on page. Please confirm.',
            });
          } else {
            primaryRec.status = 'applied';
            primaryRec.detail = 'Applied cleanly (confirmed)';
            await this.store.updateJob(session.user, primaryJob.id, {
              status: 'applied',
              notes: 'Applied with on-page confirmation via Live Browser + Agent Studio.',
            });
          }
          session.batchQueue.pendingJobIds = session.batchQueue.pendingJobIds.filter((id) => id !== primaryJob.id);
          session.batchQueue.completed += 1;
          session.queueNavigatedJobId = null;
          this.publishParallelWorkerList(session);
          this.pushMessage(session, {
            role: 'agent',
            kind: 'action',
            text:
              outcome === 'skipped'
                ? `Skipped closed posting "${primaryJob.title}" (${session.batchQueue.completed}/${session.batchQueue.total}).`
                : outcome === 'done'
                  ? `Could not find an application form for "${primaryJob.title}" (${session.batchQueue.completed}/${session.batchQueue.total}).`
                  : outcome === 'needs_confirmation'
                    ? `Action sent for "${primaryJob.title}" — marked Needs Confirmation until verified (${session.batchQueue.completed}/${session.batchQueue.total}).`
                    : `Completed "${primaryJob.title}" (${session.batchQueue.completed}/${session.batchQueue.total}).`,
          });
          this.emitState(session);
        } catch (err) {
          const msg = err instanceof Error ? err.message.slice(0, 200) : 'Unable to process opening';
          primaryRec.outcome = 'failed';
          primaryRec.status = 'failed';
          primaryRec.detail = msg;
          primaryRec.settled = true;
          await this.store.updateJob(session.user, primaryJob.id, {
            status: 'failed',
            notes: msg,
          });
          session.batchQueue.pendingJobIds = session.batchQueue.pendingJobIds.filter((id) => id !== primaryJob.id);
          session.batchQueue.completed += 1;
          session.queueNavigatedJobId = null;
          this.publishParallelWorkerList(session);
          this.pushMessage(session, {
            role: 'system',
            kind: 'text',
            text: `Skipped "${primaryJob.title}" due to navigation error: ${msg}`,
          });
          this.emitState(session);
        }

        // Wait for remaining parallel background tabs in this wave when primary finished automatically
        if (!isStale() && bgRecords.length > 0) {
          await Promise.allSettled(bgRecords.map((r) => r.promise ?? Promise.resolve()));
          if (isStale()) break;
          const pausedBg = bgRecords.find((r) => r.outcome === 'review' || r.outcome === 'gated');
          if (pausedBg) {
            await this.switchViewportToWorker(session, pausedBg);
            return;
          }
        }
      }

      if (!isStale() && session.batchQueue && session.batchQueue.pendingJobIds.length === 0) {
        const doneCount = session.batchQueue.completed;
        await this.saveSession(session.user, session.platform).catch(() => undefined);
        await this.cleanupParallelWorkers(session, false);
        session.batchQueue = null;
        session.status = 'ready';
        session.cursor = {
          ...session.cursor,
          visible: false,
          mode: 'idle',
          label: `Finished ${doneCount} queued job(s)`,
          highlightBox: null,
        };
        this.updatePlanStep(session, 'review', 'done', `Completed ${doneCount} queued application(s)`);
        this.pushMessage(session, {
          role: 'agent',
          kind: 'action',
          text: `Finished applying to all ${doneCount} queued job opening(s) in parallel.`,
        });
        this.emitCursor(session);
        this.emitState(session);
      }
    } catch {
      session.status = 'ready';
      this.emitState(session);
    }
  }

  private async runApplyCurrentOrQueued(
    session: ManagedSession,
    target?: { title?: string; company?: string; excludedCompany?: string },
  ): Promise<void> {
    if (!session.page || session.page.isClosed()) return;
    if (await this.evaluateGateAfterAction(session)) return;

    const adapter = getPlatformAdapter(session.platform);

    // 1. Dismiss cookie consent overlays and check for an Apply button BEFORE trying to fill forms
    const onSettingsPage = isAuthOrAccountSettingsUrl(session.page.url() || session.currentUrl);
    if (!onSettingsPage) {
      await this.waitForApplicationFields(session.page);
      await this.dismissCookieBannerIfPresent(session.page);
    }
    const freshControls = onSettingsPage ? [] : await this.inspectControls(session.page);
    const hasForm = hasRealApplicationForm(freshControls);
    const existingSubmit = this.findSubmitControl(freshControls);
    const applyTarget = onSettingsPage ? null : await this.findPortalApplyBox(session, freshControls);

    // Explicit target role/company (e.g. "Open Senior Backend Engineer at Orbit Systems (NOT at FakeCorp)")
    if (!onSettingsPage && !hasForm && (target?.company || target?.excludedCompany || target?.title)) {
      await this.applyOpenJobPage(session, {
        pauseBeforeSubmit: session.requirements.pauseBeforeSubmit,
        jobTitle: target.title || session.batchQueue?.activeJobTitle || session.requirements.targetRole,
        company: target.company,
        excludedCompany: target.excludedCompany,
        fromBatchQueue: false,
      });
      return;
    }

    // On a job listing page or external careers site, run our multi-hop autonomous engine cleanly!
    if (applyTarget && !(hasForm && existingSubmit)) {
      await this.applyOpenJobPage(session, {
        pauseBeforeSubmit: session.requirements.pauseBeforeSubmit,
        jobTitle: target?.title || session.batchQueue?.activeJobTitle || session.requirements.targetRole,
        company: target?.company,
        excludedCompany: target?.excludedCompany,
        fromBatchQueue: false,
      });
      return;
    }

    // 2. If already inside a real application form, fill application fields & chain Next/Review
    let filledCount = 0;
    if (hasForm || this.findNextStepControl(freshControls)) {
      filledCount = (await this.runFillForm(session)).length;
      if (session.pauseReason || session.abortWork) return;
    }

    const postControls = onSettingsPage ? [] : await this.inspectControls(session.page);
    const submitBtn = this.findSubmitControl(postControls);
    if (submitBtn && (await this.pauseOnSubmitIfReady(session, [submitBtn]))) {
      return;
    }

    const applyBtn = submitBtn;

    if (!applyBtn && filledCount === 0) {
      // Fallback: check queued jobs for this platform; if empty on a dashboard/settings page, discover jobs automatically!
      let queued = await this.store.listJobs(session.user, { platform: session.platform, status: 'queued' });
      if (queued.length === 0 && adapter.supportsSearch) {
        await this.runSearchJobs(session);
        if (session.pauseReason || session.abortWork) return;
        queued = await this.store.listJobs(session.user, { platform: session.platform, status: 'queued' });
      }

      const nextJob: JobOpening | undefined = queued[0];
      if (nextJob) {
        this.pushMessage(session, {
          role: 'agent',
          kind: 'action',
          text: `Opening queued job "${nextJob.title}" at ${nextJob.company} on the left…`,
        });
        await session.page.goto(nextJob.jobUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined);
        await session.page.waitForTimeout(800);
        await this.captureFallbackFrame(session);
        if (await this.evaluateGateAfterAction(session)) return;

        await this.applyOpenJobPage(session, {
          pauseBeforeSubmit: session.requirements.pauseBeforeSubmit,
          jobTitle: nextJob.title,
          company: nextJob.company,
          fromBatchQueue: false,
        });
        return;
      }

      const isEmptyPage = await session.page
        .evaluate(() => (document.body?.innerText || '').trim().length === 0)
        .catch(() => false);
      if (isEmptyPage) {
        this.pushMessage(session, {
          role: 'agent',
          kind: 'text',
          text: `The page ${session.currentUrl} stayed empty, even after I refreshed it. Nothing was filled. The site may be busy: wait a minute and try again.`,
        });
        return;
      }
      this.pushMessage(session, {
        role: 'agent',
        kind: 'text',
        text: `No Apply button or queued openings were extracted yet on ${session.currentUrl}. Click a job card on the left, then click "Fill Form & Resume" or "Apply / Next Step".`,
      });
      return;
    }

    const targetBtn = applyBtn ?? submitBtn;
    if (!targetBtn) {
      this.pushMessage(session, {
        role: 'agent',
        kind: 'text',
        text: `No Submit or Apply button was visible yet on ${session.currentUrl}. Review the open page on the left and click Apply or Next manually if needed.`,
      });
      return;
    }
    await this.cursorClickControl(session, targetBtn, `Clicking "${targetBtn.text || 'Apply'}"`);
    await session.page.waitForTimeout(1000);
    await this.captureFallbackFrame(session);

    if (await this.evaluateGateAfterAction(session)) return;

    // Newly opened modal/form after clicking Apply -> fill it right away!
    await this.runFillForm(session);
    if (session.pauseReason || session.abortWork) return;
    await this.pauseOnSubmitIfReady(session);
  }

  async closeSession(userId: string, platform: PlatformName): Promise<void> {
    const key = this.sessionKey(userId, platform);
    const session = this.sessions.get(key);
    if (!session) return;
    this.clearIdleTimer(session);
    session.abortWork = true;
    session.builtIn = undefined;
    session.queueRunEpoch += 1;
    this.stopClaude(session);
    if (session.parallelWorkers) {
      for (const rec of session.parallelWorkers.values()) {
        rec.workerSession.abortWork = true;
        this.stopClaude(rec.workerSession);
      }
    }
    if (session.fallbackTimer) {
      clearTimeout(session.fallbackTimer);
      session.fallbackTimer = null;
    }
    if (session.frameTimer) {
      clearTimeout(session.frameTimer);
      session.frameTimer = null;
    }
    this.sessions.delete(key);

    if (session.cdp) {
      const prevCdp = session.cdp;
      session.cdp = null;
      await withTimeout(prevCdp.send('Page.stopScreencast'), 1500).catch(() => undefined);
      await withTimeout(prevCdp.detach(), 1500).catch(() => undefined);
    }
    if (session.context) {
      if (session.sessionSaved) {
        await withTimeout(
          this.persistContextStorageState(session.user, platform, session.context, false),
          4000,
        ).catch(() => undefined);
      }
      await withTimeout(session.context.close(), 5000).catch(() => undefined);
    }
  }

  async closeAll(): Promise<void> {
    const keys = Array.from(this.sessions.keys());
    for (const k of keys) {
      const s = this.sessions.get(k);
      if (s) {
        await this.closeSession(s.user.id, s.platform);
      }
    }
  }
}
