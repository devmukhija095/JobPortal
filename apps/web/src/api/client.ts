import type {
  AgentConfigView,
  AgentProviderId,
  AgentProviderMeta,
  AgentRequirements,
  AgentSessionSnapshot,
  AgentTrainedAnswer,
  AuthSession,
  AutomationRunReport,
  CallRecallSnapshot,
  CandidateProfile,
  CandidateProject,
  DailyActionSheetResponse,
  DashboardAutomationState,
  DashboardSummaryResponse,
  DiscoveredJobItem,
  EmailOutreachItem,
  EmailOutreachSendSummary,
  EmailOutreachSettingsView,
  EmailOutreachStatus,
  EmailSendMode,
  GeneratedQaItem,
  InterviewPrepSheet,
  JobOpening,
  JobStatus,
  LinkedInConnection,
  PhoneLeadStatus,
  PhoneOutreachLead,
  PlatformName,
  PlatformSummary,
  PublicFeedId,
  ResumeVariant,
  RunnerStateSnapshot,
  SmtpPreset,
  WeeklyAnalyticsResponse,
} from '../types';

const TOKEN_KEY = 'jobportal_session';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function getStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    return parsed?.accessToken ? parsed : null;
  } catch {
    return null;
  }
}

export function setStoredSession(session: AuthSession | null): void {
  if (!session) {
    localStorage.removeItem(TOKEN_KEY);
  } else {
    localStorage.setItem(TOKEN_KEY, JSON.stringify(session));
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = getStoredSession();
  const headers = new Headers(init.headers);
  if (session?.accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${session.accessToken}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) {
    throw new ApiError(res.status, data.error || data.message || `Request failed (${res.status})`);
  }
  return data;
}

export async function downloadAuthenticatedFile(
  path: string,
  init: RequestInit = {},
  fallbackFilename = 'download',
): Promise<void> {
  const session = getStoredSession();
  const headers = new Headers(init.headers);
  if (session?.accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${session.accessToken}`);
  }
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, errBody.error || errBody.message || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') ?? '';
  const nameMatch = disp.match(/filename="?([^"]+)"?/i);
  const filename = nameMatch?.[1] || fallbackFilename;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  health: () =>
    request<{
      status: string;
      storageMode: 'postgres' | 'supabase' | 'local';
      capabilities?: { externalPopout: boolean; maxParallelJobs?: number };
      timestamp: string;
    }>('/api/health'),

  signup: (email: string, password: string) =>
    request<{ user: AuthSession | null; needsEmailConfirmation: boolean }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  login: (email: string, password: string) =>
    request<{ user: AuthSession }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () =>
    request<{ user: { id: string; email: string }; storageMode: 'postgres' | 'supabase' | 'local' }>(
      '/api/auth/me',
    ),

  getProfile: () => request<{ profile: CandidateProfile }>('/api/profile'),

  updateProfile: (payload: Omit<CandidateProfile, 'userId' | 'resumePath' | 'resumeFilename' | 'resumeMime' | 'resumeSize' | 'updatedAt'>) =>
    request<{ profile: CandidateProfile }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  uploadResume: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{
      profile: CandidateProfile;
      extractedFields?: string[];
      usedAiProvider?: string;
    }>('/api/profile/resume', {
      method: 'POST',
      body: form,
    });
  },

  analyzeResume: () =>
    request<{
      profile: CandidateProfile;
      extractedFields?: string[];
      usedAiProvider?: string;
    }>('/api/profile/resume/analyze', {
      method: 'POST',
    }),

  downloadResumeUrl: () => {
    const session = getStoredSession();
    return `/api/profile/resume/download?token=${encodeURIComponent(session?.accessToken ?? '')}`;
  },

  getPlatforms: () => request<{ platforms: PlatformSummary[] }>('/api/platforms'),

  selectPlatform: (platform: PlatformName) =>
    request<{ selected: PlatformName; platforms: PlatformSummary[] }>(
      `/api/platforms/${platform}/select`,
      { method: 'POST' },
    ),

  openPortalLogin: (platform: PlatformName) =>
    request<{ opened: boolean; url: string; message: string }>(
      `/api/platforms/${platform}/open-login`,
      { method: 'POST' },
    ),

  savePortalSession: (platform: PlatformName) =>
    request<{ saved: boolean; platforms: PlatformSummary[] }>(
      `/api/platforms/${platform}/save-session`,
      { method: 'POST' },
    ),

  searchPlatformJobs: (
    platform: PlatformName,
    payload: { query: string; location?: string; maxResults?: number },
  ) =>
    request<{
      blocked: 'captcha' | 'login' | null;
      message: string;
      foundCount: number;
      importedCount: number;
    }>(`/api/platforms/${platform}/search-jobs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listJobs: (platform?: PlatformName) =>
    request<{ jobs: JobOpening[] }>(platform ? `/api/jobs?platform=${platform}` : '/api/jobs'),

  addJob: (payload: {
    platform: PlatformName;
    title: string;
    company?: string;
    location?: string;
    salary?: string;
    recruiterContact?: string;
    jobUrl: string;
    notes?: string;
  }) =>
    request<{ job: JobOpening }>('/api/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importJobsCsv: (platform: PlatformName, csvText: string) =>
    request<{ parsedCount: number; importedCount: number; jobs: JobOpening[] }>(
      '/api/jobs/import-csv',
      {
        method: 'POST',
        body: JSON.stringify({ platform, csvText }),
      },
    ),

  updateJob: (id: string, patch: { status?: JobStatus; notes?: string }) =>
    request<{ job: JobOpening }>(`/api/jobs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteJob: (id: string) =>
    request<{ deleted: boolean }>(`/api/jobs/${id}`, { method: 'DELETE' }),

  runnerStatus: () => request<RunnerStateSnapshot>('/api/runner/status'),

  startRun: (payload: {
    platform: PlatformName;
    jobIds: string[];
    pauseBeforeSubmit: boolean;
    delaySeconds: number;
  }) =>
    request<RunnerStateSnapshot>('/api/runner/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resumeRun: () => request<{ resumed: boolean }>('/api/runner/resume', { method: 'POST' }),
  skipJob: () => request<{ skipped: boolean }>('/api/runner/skip', { method: 'POST' }),
  stopRun: () => request<{ stopped: boolean }>('/api/runner/stop', { method: 'POST' }),

  subscribeRunnerEvents: (onState: (snapshot: RunnerStateSnapshot) => void): (() => void) => {
    const session = getStoredSession();
    if (!session?.accessToken) return () => undefined;
    let es: EventSource | null = null;
    let closed = false;
    const timer = window.setTimeout(() => {
      if (closed) return;
      es = new EventSource(
        `/api/runner/events?token=${encodeURIComponent(session.accessToken)}`,
      );
      es.addEventListener('state', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent<string>).data) as RunnerStateSnapshot;
          onState(parsed);
        } catch {
          // ignore malformed chunk
        }
      });
    }, 40);
    return () => {
      closed = true;
      window.clearTimeout(timer);
      es?.close();
      es = null;
    };
  },

  agentStart: (platform: PlatformName, url?: string) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/start`, {
      method: 'POST',
      body: JSON.stringify(url ? { url } : {}),
    }),

  agentChat: (platform: PlatformName, message: string) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  agentUpdateRequirements: (platform: PlatformName, patch: Partial<AgentRequirements>) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/requirements`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  agentNavigate: (platform: PlatformName, url: string) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/navigate`, {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  agentHistory: (platform: PlatformName, dir: 'back' | 'forward' | 'reload') =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/history`, {
      method: 'POST',
      body: JSON.stringify({ dir }),
    }),

  agentSaveSession: (platform: PlatformName) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/save-session`, {
      method: 'POST',
    }),

  agentImportSession: (platform: PlatformName, rawCookies: string) =>
    request<{ snapshot: AgentSessionSnapshot; importedCount: number }>(
      `/api/agent/${platform}/import-session`,
      {
        method: 'POST',
        body: JSON.stringify({ rawCookies }),
      },
    ),

  agentRestart: (platform: PlatformName) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/restart`, {
      method: 'POST',
    }),

  agentDomMap: (platform: PlatformName) =>
    request<{
      url: string;
      title: string;
      archetype: string;
      elements: Array<{
        id: number;
        controlIndex: number;
        ref: string;
        tag: string;
        role: string;
        type: string;
        text: string;
        label: string;
        placeholder: string;
        value: string;
        required: boolean;
        checked?: boolean;
        inViewport: boolean;
        isApplyAction: boolean;
        box: { x: number; y: number; width: number; height: number };
      }>;
    }>(`/api/agent/${platform}/dom-map`),

  agentApplyJobs: (
    platform: PlatformName,
    payload: { jobIds: string[]; pauseBeforeSubmit?: boolean; delaySeconds?: number },
  ) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/apply-jobs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  agentContinue: (platform: PlatformName) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/continue`, {
      method: 'POST',
    }),

  agentSkipJob: (platform: PlatformName) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/skip`, {
      method: 'POST',
    }),

  agentFocusJob: (platform: PlatformName, jobId: string) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/focus-job`, {
      method: 'POST',
      body: JSON.stringify({ jobId }),
    }),

  agentStop: (platform: PlatformName) =>
    request<{ snapshot: AgentSessionSnapshot }>(`/api/agent/${platform}/stop`, {
      method: 'POST',
    }),

  agentPopout: (platform: PlatformName) =>
    request<{ opened: boolean; cloudHeadless?: boolean; url: string; message: string }>(
      `/api/agent/${platform}/popout`,
      {
        method: 'POST',
      },
    ),

  agentGetConfig: () =>
    request<{ config: AgentConfigView; providers: AgentProviderMeta[] }>('/api/agent/config'),

  agentSaveConfig: (payload: {
    provider: AgentProviderId;
    model?: string;
    baseUrl?: string;
    apiKey?: string;
    clearKey?: boolean;
  }) =>
    request<{ config: AgentConfigView; providers: AgentProviderMeta[] }>('/api/agent/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  agentTestConfig: (payload: {
    provider: AgentProviderId;
    model?: string;
    baseUrl?: string;
    apiKey?: string;
  }) =>
    request<{
      ok: boolean;
      provider: AgentProviderId;
      model: string;
      latencyMs: number;
      message: string;
    }>('/api/agent/config/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  agentListTraining: () => request<{ rules: AgentTrainedAnswer[] }>('/api/agent/training'),

  agentSaveTraining: (payload: {
    questionPattern: string;
    answer: string;
    category?: string;
    matchMode?: 'contains' | 'exact';
  }) =>
    request<{ rule: AgentTrainedAnswer }>('/api/agent/training', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  agentDeleteTraining: (id: string) =>
    request<{ deleted: boolean }>(`/api/agent/training/${id}`, {
      method: 'DELETE',
    }),

  agentWsUrl: (platform: PlatformName, initialUrl?: string): string => {
    const session = getStoredSession();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({ token: session?.accessToken ?? '', frames: 'binary' });
    if (initialUrl) params.set('url', initialUrl);
    return `${proto}//${window.location.host}/api/agent/${platform}/ws?${params.toString()}`;
  },

  // ---- Email Outreach API ----

  outreachGetSettings: () =>
    request<{
      settings: EmailOutreachSettingsView;
      presets: SmtpPreset[];
      imapDefaults?: { host: string; port: number; secure: boolean };
      sentToday: number;
      hasResume: boolean;
      resumeFilename: string;
    }>('/api/outreach/settings'),

  outreachSaveSettings: (payload: {
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    clearPassword?: boolean;
    fromName?: string;
    fromEmail?: string;
    templateSubject?: string;
    templateBody?: string;
    sendMode?: EmailSendMode;
    dailyLimit?: number;
    minDelaySeconds?: number;
    useLlmPersonalize?: boolean;
    attachResume?: boolean;
    digestEmailEnabled?: boolean;
    digestRecipientEmail?: string;
    imapSyncEnabled?: boolean;
    imapHost?: string;
    imapPort?: number;
    imapSecure?: boolean;
    minMatchScore?: number;
    followUpEnabled?: boolean;
    followUpDays?: number;
    maxFollowUps?: number;
    followUpTemplate?: string;
    warmupEnabled?: boolean;
    warmupStartCap?: number;
    warmupStepPerDay?: number;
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
    publicFeedsEnabled?: PublicFeedId[];
    jobAlertImapEnabled?: boolean;
    telegramBotToken?: string;
    clearTelegramToken?: boolean;
    telegramChatId?: string;
    alertWebhookUrl?: string;
  }) =>
    request<{ settings: EmailOutreachSettingsView; presets: SmtpPreset[] }>(
      '/api/outreach/settings',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),

  outreachTestSettings: (payload: {
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    clearPassword?: boolean;
    fromName?: string;
    fromEmail?: string;
    sendSample?: boolean;
  }) =>
    request<{ ok: boolean; message: string }>('/api/outreach/settings/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  outreachListItems: (status?: EmailOutreachStatus) =>
    request<{ items: EmailOutreachItem[]; sentToday: number; dailyLimit: number }>(
      status ? `/api/outreach/items?status=${encodeURIComponent(status)}` : '/api/outreach/items',
    ),

  outreachAddManual: (payload: {
    recipientEmail: string;
    recipientName?: string;
    company?: string;
    role?: string;
    location?: string;
    contactPhone?: string;
    platform?: PlatformName;
    sourceUrl?: string;
    sourceSnippet?: string;
    useLlm?: boolean;
    approveNow?: boolean;
  }) =>
    request<{ item: EmailOutreachItem; added: EmailOutreachItem[]; skippedDuplicates: string[] }>(
      '/api/outreach/items/manual',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  outreachImportText: (payload: {
    text: string;
    platform?: PlatformName;
    sourceUrl?: string;
    defaultRole?: string;
    defaultCompany?: string;
    useLlm?: boolean;
  }) =>
    request<{
      foundCount: number;
      addedCount: number;
      added: EmailOutreachItem[];
      skippedDuplicates: string[];
      phoneLeadsFoundCount?: number;
      phoneLeadsAddedCount?: number;
      phoneLeadsAdded?: PhoneOutreachLead[];
      phoneSkippedDuplicates?: string[];
    }>('/api/outreach/items/import-text', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  outreachImportCsv: (payload: { csv: string; platform?: PlatformName; useLlm?: boolean }) =>
    request<{
      foundCount: number;
      addedCount: number;
      added: EmailOutreachItem[];
      skippedDuplicates: string[];
    }>('/api/outreach/items/import-csv', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  outreachScan: (payload: {
    platform: PlatformName;
    mode: 'current_page' | 'linkedin_posts';
    query?: string;
    maxScrolls?: number;
    useLlm?: boolean;
    autoSend?: boolean;
  }) =>
    request<{
      url: string;
      gate: 'none' | 'login' | 'captcha';
      gateReason: string;
      foundCount: number;
      addedCount: number;
      added: EmailOutreachItem[];
      skippedDuplicates: string[];
      phoneLeadsFoundCount?: number;
      phoneLeadsAddedCount?: number;
      phoneLeadsAdded?: PhoneOutreachLead[];
      phoneSkippedDuplicates?: string[];
      sendSummary?: EmailOutreachSendSummary | null;
    }>('/api/outreach/scan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  outreachRedraft: (id: string, useLlm?: boolean) =>
    request<{ item: EmailOutreachItem }>(`/api/outreach/items/${encodeURIComponent(id)}/draft`, {
      method: 'POST',
      body: JSON.stringify({ useLlm }),
    }),

  outreachUpdateItem: (
    id: string,
    payload: {
      recipientName?: string;
      company?: string;
      role?: string;
      location?: string;
      contactPhone?: string;
      subject?: string;
      body?: string;
      status?: 'draft' | 'approved' | 'skipped';
    },
  ) =>
    request<{ item: EmailOutreachItem }>(`/api/outreach/items/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  outreachDeleteItem: (id: string) =>
    request<{ deleted: boolean }>(`/api/outreach/items/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  outreachSend: (payload: { itemIds?: string[]; allowAutoDrafts?: boolean } = {}) =>
    request<EmailOutreachSendSummary>('/api/outreach/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  outreachSyncReplies: () =>
    request<{
      ok: boolean;
      scanned: number;
      replied: number;
      bounced: number;
      message: string;
      items: EmailOutreachItem[];
    }>('/api/outreach/sync-replies', {
      method: 'POST',
    }),

  outreachTestDigest: () =>
    request<{ sent: boolean; recipient: string; message: string }>('/api/outreach/digest/test', {
      method: 'POST',
    }),

  // ---- Dashboard, Automation & Phone Leads API ----

  dashboardGetSummary: () => request<DashboardSummaryResponse>('/api/dashboard/summary'),

  automationSaveConfig: (payload: {
    automationEnabled: boolean;
    automationTimezone?: string;
    scanStartHour?: number;
    scanStartMinute?: number;
    scanEndHour?: number;
    scanEndMinute?: number;
    automationPlatforms?: PlatformName[];
    automationKeywords?: string[];
    automationMaxScrolls?: number;
    dailyLimit?: number;
    minDelaySeconds?: number;
    attachResume?: boolean;
    useLlmPersonalize?: boolean;
    digestEmailEnabled?: boolean;
    digestRecipientEmail?: string;
    imapSyncEnabled?: boolean;
    imapHost?: string;
    imapPort?: number;
    imapSecure?: boolean;
    minMatchScore?: number;
    followUpEnabled?: boolean;
    followUpDays?: number;
    maxFollowUps?: number;
    followUpTemplate?: string;
    warmupEnabled?: boolean;
    warmupStartCap?: number;
    warmupStepPerDay?: number;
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
    publicFeedsEnabled?: PublicFeedId[];
    jobAlertImapEnabled?: boolean;
    telegramBotToken?: string;
    clearTelegramToken?: boolean;
    telegramChatId?: string;
    alertWebhookUrl?: string;
  }) =>
    request<{ settings: EmailOutreachSettingsView; automation: DashboardAutomationState }>(
      '/api/automation/config',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),

  automationRun: (payload: { action: 'scan' | 'apply' | 'full'; skipDelay?: boolean }) =>
    request<{
      status: string;
      report: AutomationRunReport | null;
      summary: DashboardSummaryResponse;
    }>('/api/automation/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  phoneLeadsList: (status?: PhoneLeadStatus) =>
    request<{ leads: PhoneOutreachLead[] }>(
      status
        ? `/api/outreach/phone-leads?status=${encodeURIComponent(status)}`
        : '/api/outreach/phone-leads',
    ),

  phoneLeadsAddManual: (payload: {
    phoneNumber: string;
    contactName?: string;
    company?: string;
    role?: string;
    location?: string;
    platform?: PlatformName;
    sourceUrl?: string;
    sourceSnippet?: string;
    notes?: string;
  }) =>
    request<{ lead: PhoneOutreachLead; added: PhoneOutreachLead[]; skippedDuplicates: string[] }>(
      '/api/outreach/phone-leads/manual',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  phoneLeadsUpdate: (
    id: string,
    payload: {
      contactName?: string;
      company?: string;
      role?: string;
      location?: string;
      status?: PhoneLeadStatus;
      notes?: string;
    },
  ) =>
    request<{ lead: PhoneOutreachLead }>(`/api/outreach/phone-leads/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  phoneLeadsDelete: (id: string) =>
    request<{ deleted: boolean }>(`/api/outreach/phone-leads/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // ---- Power Automation Suite API ----

  outreachRunFollowUps: (payload: { force?: boolean; skipDelay?: boolean } = {}) =>
    request<{ sent: number; failed: number; eligible: number; message: string }>(
      '/api/outreach/follow-ups/run',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  outreachVerifyEmail: (email: string) =>
    request<{
      ok: boolean;
      email: string;
      domain: string;
      reason: string;
      suggestion?: string | null;
      mxChecked: boolean;
    }>('/api/outreach/verify-email', { method: 'POST', body: JSON.stringify({ email }) }),

  outreachDownloadCoverLetter: (itemId: string, company = 'company') =>
    downloadAuthenticatedFile(
      `/api/outreach/items/${encodeURIComponent(itemId)}/cover-letter`,
      { method: 'POST' },
      `Cover_Letter_${company.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf`,
    ),

  resumesList: () => request<{ resumes: ResumeVariant[] }>('/api/resumes'),

  resumesUpload: (payload: {
    file: File;
    label?: string;
    targetRole?: string;
    skills?: string;
    isDefault?: boolean;
  }) => {
    const form = new FormData();
    if (payload.label) form.append('label', payload.label);
    if (payload.targetRole) form.append('targetRole', payload.targetRole);
    if (payload.skills) form.append('skills', payload.skills);
    form.append('isDefault', payload.isDefault ? 'true' : 'false');
    form.append('file', payload.file);
    return request<{ resume: ResumeVariant }>('/api/resumes', { method: 'POST', body: form });
  },

  resumesDownload: (id: string, filename = 'resume.pdf') =>
    downloadAuthenticatedFile(`/api/resumes/${encodeURIComponent(id)}/download`, {}, filename),

  resumesDelete: (id: string) =>
    request<{ deleted: boolean }>(`/api/resumes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  projectsList: () => request<{ projects: CandidateProject[] }>('/api/projects'),

  projectsAdd: (payload: { name: string; url: string; description?: string; tags?: string[] }) =>
    request<{ project: CandidateProject }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  projectsDelete: (id: string) =>
    request<{ deleted: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  discoverAts: (payload: { targets: string[]; saveJobs?: boolean; draftEmails?: boolean }) =>
    request<{
      foundCount: number;
      savedJobsCount: number;
      draftedCount: number;
      jobs: DiscoveredJobItem[];
      errors: string[];
    }>('/api/discovery/ats', { method: 'POST', body: JSON.stringify(payload) }),

  discoverFeeds: (payload: {
    feeds?: PublicFeedId[];
    maxPerFeed?: number;
    saveJobs?: boolean;
    draftEmails?: boolean;
  }) =>
    request<{
      foundCount: number;
      emailsFound: number;
      savedJobsCount: number;
      draftedCount: number;
      jobs: DiscoveredJobItem[];
      errors: string[];
    }>('/api/discovery/feeds', { method: 'POST', body: JSON.stringify(payload) }),

  discoverCompanyEmails: (payload: {
    domainOrUrl: string;
    draftLeads?: boolean;
    role?: string;
    company?: string;
  }) =>
    request<{
      domain: string;
      emails: string[];
      checkedUrls: string[];
      draftedCount: number;
    }>('/api/discovery/company-emails', { method: 'POST', body: JSON.stringify(payload) }),

  discoverCheckLink: (url: string) =>
    request<{ alive: boolean; status: number; reason: string }>('/api/discovery/check-link', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  discoverJobAlerts: () =>
    request<{
      ok: boolean;
      scanned: number;
      jobsFound: number;
      emailsFound: number;
      savedJobsCount: number;
      draftedCount: number;
      message: string;
    }>('/api/discovery/job-alerts', { method: 'POST' }),

  qaGenerate: (payload: {
    company?: string;
    role?: string;
    jobDescription?: string;
    saveToMemory?: boolean;
  }) =>
    request<{ items: GeneratedQaItem[]; savedCount: number }>('/api/qa/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyticsWeekly: (days = 7) =>
    request<WeeklyAnalyticsResponse>(`/api/analytics/weekly?days=${encodeURIComponent(days)}`),

  recallSearch: (q = '') =>
    request<{ snapshots: CallRecallSnapshot[] }>(
      q.trim() ? `/api/recall?q=${encodeURIComponent(q.trim())}` : '/api/recall',
    ),

  interviewDownloadIcs: (id: string, company = 'call') =>
    downloadAuthenticatedFile(
      `/api/interviews/${encodeURIComponent(id)}/calendar.ics`,
      {},
      `interview_${company.replace(/[^a-zA-Z0-9]+/g, '_')}.ics`,
    ),

  interviewPrep: (id: string) =>
    request<{ prep: InterviewPrepSheet }>(`/api/interviews/${encodeURIComponent(id)}/prep`),

  referralsList: () =>
    request<{ count: number; connections: LinkedInConnection[] }>('/api/referrals'),

  referralsImport: (csv: string) =>
    request<{ importedCount: number }>('/api/referrals/import', {
      method: 'POST',
      body: JSON.stringify({ csv }),
    }),

  referralsMatch: (company: string, role?: string, jobUrl?: string) => {
    const params = new URLSearchParams({ company });
    if (role) params.set('role', role);
    if (jobUrl) params.set('jobUrl', jobUrl);
    return request<{
      company: string;
      matches: Array<{ connection: LinkedInConnection; dmDraft: string }>;
    }>(`/api/referrals/match?${params.toString()}`);
  },

  actionSheetGet: () => request<DailyActionSheetResponse>('/api/action-sheet'),

  alertsTest: () =>
    request<{
      ok: boolean;
      results: { email: boolean; telegram: boolean; webhook: boolean };
    }>('/api/alerts/test', { method: 'POST' }),
};
