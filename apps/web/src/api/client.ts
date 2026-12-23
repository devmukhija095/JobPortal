import type {
  AgentConfigView,
  AgentProviderId,
  AgentProviderMeta,
  AgentRequirements,
  AgentSessionSnapshot,
  AgentTrainedAnswer,
  AuthSession,
  AutomationRunReport,
  CandidateProfile,
  DashboardAutomationState,
  DashboardSummaryResponse,
  EmailOutreachItem,
  EmailOutreachSendSummary,
  EmailOutreachSettingsView,
  EmailOutreachStatus,
  EmailSendMode,
  JobOpening,
  JobStatus,
  PhoneLeadStatus,
  PhoneOutreachLead,
  PlatformName,
  PlatformSummary,
  RunnerStateSnapshot,
  SmtpPreset,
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

export const api = {
  health: () =>
    request<{
      status: string;
      storageMode: 'postgres' | 'supabase' | 'local';
      capabilities?: { externalPopout: boolean };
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

  listJobs: (platform: PlatformName) =>
    request<{ jobs: JobOpening[] }>(`/api/jobs?platform=${platform}`),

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
    const params = new URLSearchParams({ token: session?.accessToken ?? '' });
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
    scanEndHour?: number;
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
};
