import type { CrewCommand } from '../agent/commands.js';
import type {
  AuthUser,
  AutomationRunReport,
  PlatformName,
  ReportAppliedCompany,
  ReportNotAppliedItem,
} from '../types.js';
import type { BrowserAgentService } from './browser-agent.service.js';
import type { DataStoreService } from './data-store.service.js';
import { getPlatformAdapter } from './platform-registry.js';

export interface PlatformProfileResult {
  ok: boolean;
  detail: string;
}

export interface PlatformApplyResult {
  applied: ReportAppliedCompany[];
  notApplied: ReportNotAppliedItem[];
  notes: string[];
}

export function formatCommandReport(report: AutomationRunReport | null): string {
  if (!report) return 'No saved command reports yet.';
  const lines = [report.summary];
  if (report.appliedCompanies.length > 0) {
    lines.push(
      'Applied / ready for review:',
      ...report.appliedCompanies.map(
        (a) => `• ${a.company} — ${a.role} (${a.platform}${a.location ? `, ${a.location}` : ''})`,
      ),
    );
  }
  if (report.notAppliedItems.length > 0) {
    lines.push(
      `Not applied (${report.notAppliedItems.length}):`,
      ...report.notAppliedItems.slice(0, 10).map((n) => `• ${n.company} — ${n.role} (${n.status}: ${n.reason})`),
    );
  }
  if (report.gateNotes.length > 0) {
    lines.push('Notes:', ...report.gateNotes.slice(0, 8).map((note) => `• ${note}`));
  }
  return lines.join('\n');
}

export interface CommandOrchestratorHooks {
  executePlatformProfile?: (
    user: AuthUser,
    platform: PlatformName,
    signal: AbortSignal,
  ) => Promise<PlatformProfileResult>;
  executePlatformApply?: (
    user: AuthUser,
    platform: PlatformName,
    limit: number,
    signal: AbortSignal,
  ) => Promise<PlatformApplyResult>;
}

export interface CommandRunStatus {
  runId: string | null;
  state: 'idle' | 'running' | 'completed' | 'stopped' | 'failed';
  commandKind: 'profile' | 'apply' | null;
  target: PlatformName | 'all' | null;
  activePlatform: PlatformName | null;
  platformsPlanned: PlatformName[];
  platformsCompleted: Array<{ platform: PlatformName; status: string; detail: string }>;
  startedAt: string | null;
  finishedAt: string | null;
  summary: string;
  latestReport: AutomationRunReport | null;
}

interface ActiveRunHandle {
  controller: AbortController;
  promise: Promise<void>;
  status: CommandRunStatus;
}

const COMMAND_STATE_PREFIX = 'command_state:';

/**
 * Unified, memory-safe command orchestrator for ApplyPilot.
 * - Executes platforms sequentially (1 browser context at a time)
 * - Skips platforms without a saved session when running `all`
 * - Enforces immediate cancellation via AbortController + stopAgentWork()
 * - Persists reports to `automation_run_reports` (local JSON / Postgres / Supabase)
 * - Never bypasses CAPTCHAs/logins and never auto-submits final applications
 */
export class CommandOrchestratorService {
  private readonly activeRuns = new Map<string, ActiveRunHandle>();
  private readonly lastStatus = new Map<string, CommandRunStatus>();
  private readonly hooks: CommandOrchestratorHooks;

  constructor(
    private readonly store: DataStoreService,
    private readonly agent: BrowserAgentService,
    hooks: CommandOrchestratorHooks = {},
  ) {
    this.hooks = hooks;
  }

  private emptyStatus(): CommandRunStatus {
    return {
      runId: null,
      state: 'idle',
      commandKind: null,
      target: null,
      activePlatform: null,
      platformsPlanned: [],
      platformsCompleted: [],
      startedAt: null,
      finishedAt: null,
      summary: 'No command run yet.',
      latestReport: null,
    };
  }

  async getStatus(userId: string): Promise<CommandRunStatus> {
    const active = this.activeRuns.get(userId);
    if (active) return { ...active.status, platformsCompleted: [...active.status.platformsCompleted] };
    const cached = this.lastStatus.get(userId);
    if (cached) return { ...cached, platformsCompleted: [...cached.platformsCompleted] };

    const rec = await this.store.getSchedulerRecord(`${COMMAND_STATE_PREFIX}${userId}`);
    if (rec?.ownerId) {
      try {
        return JSON.parse(rec.ownerId) as CommandRunStatus;
      } catch {
        // ignore corrupted snapshot
      }
    }
    const latest = (await this.listReports(userId, 1))[0] ?? null;
    return { ...this.emptyStatus(), latestReport: latest, summary: latest?.summary ?? 'No command run yet.' };
  }

  async listReports(userId: string, limit = 15): Promise<AutomationRunReport[]> {
    return this.store.listAutomationRunReports(userId, limit);
  }

  async waitForIdle(userId: string): Promise<void> {
    const active = this.activeRuns.get(userId);
    if (active) {
      await active.promise.catch(() => undefined);
    }
  }

  async stop(user: AuthUser): Promise<{ stopped: boolean; message: string; status: CommandRunStatus }> {
    const active = this.activeRuns.get(user.id);
    if (!active) {
      const current = await this.getStatus(user.id);
      return { stopped: false, message: 'No command is currently running.', status: current };
    }
    const platform = active.status.activePlatform;
    active.controller.abort();
    if (platform) {
      await this.agent.stopAgentWork(user, platform).catch(() => undefined);
    }
    return {
      stopped: true,
      message: `Stop signal sent${platform ? ` (halting ${getPlatformAdapter(platform).name})` : ''}. Saving partial report...`,
      status: { ...active.status },
    };
  }

  async start(
    user: AuthUser,
    command: Extract<CrewCommand, { kind: 'profile' | 'apply' }>,
    originPlatform?: PlatformName,
  ): Promise<{ status: 'started' | 'busy'; message: string; run: CommandRunStatus }> {
    if (this.activeRuns.has(user.id)) {
      const existing = await this.getStatus(user.id);
      return {
        status: 'busy',
        message: 'A command run is already active. Use /stop to cancel it first.',
        run: existing,
      };
    }

    const connections = await this.store.getPlatforms(user);
    const savedSet = new Set(connections.filter((c) => c.sessionSaved).map((c) => c.platform));

    const planned: PlatformName[] =
      command.target === 'all'
        ? connections.filter((c) => c.sessionSaved && getPlatformAdapter(c.platform).supportsSearch).map((c) => c.platform)
        : [command.target];

    const skippedNotes: string[] = [];
    if (command.target === 'all' && planned.length === 0) {
      const msg =
        'No saved platform sessions found yet. Open a job site inside ApplyPilot, sign in once, click Save Session, then re-run /profile all or /apply all.';
      const idleStatus: CommandRunStatus = {
        ...this.emptyStatus(),
        state: 'failed',
        commandKind: command.kind,
        target: command.target,
        summary: msg,
      };
      this.lastStatus.set(user.id, idleStatus);
      return { status: 'started', message: msg, run: idleStatus };
    }

    if (command.target === 'all') {
      const disconnected = connections.filter((c) => !c.sessionSaved && getPlatformAdapter(c.platform).supportsSearch);
      if (disconnected.length > 0) {
        skippedNotes.push(
          `Skipped ${disconnected.length} site(s) without saved session: ${disconnected.map((c) => c.platform).join(', ')}.`,
        );
      }
    } else if (!savedSet.has(command.target)) {
      skippedNotes.push(
        `Warning: ${getPlatformAdapter(command.target).name} has no saved session yet — login wall may pause the run.`,
      );
    }

    const startedAt = new Date().toISOString();
    const runStatus: CommandRunStatus = {
      runId: `cmd-${Date.now()}`,
      state: 'running',
      commandKind: command.kind,
      target: command.target,
      activePlatform: planned[0] ?? null,
      platformsPlanned: planned,
      platformsCompleted: [],
      startedAt,
      finishedAt: null,
      summary: `Running /${command.kind} on ${planned.length} platform(s)...`,
      latestReport: null,
    };

    const controller = new AbortController();
    const promise = this.executeRun(user, command, planned, skippedNotes, runStatus, controller.signal, originPlatform);
    this.activeRuns.set(user.id, { controller, promise, status: runStatus });

    return {
      status: 'started',
      message: `Started /${command.kind} ${command.target}${command.kind === 'apply' ? ` (up to ${command.limit} job(s)/site)` : ''} across ${planned.length} platform(s). Use /status or /stop anytime.`,
      run: { ...runStatus },
    };
  }

  private async executeRun(
    user: AuthUser,
    command: Extract<CrewCommand, { kind: 'profile' | 'apply' }>,
    planned: PlatformName[],
    initialNotes: string[],
    runStatus: CommandRunStatus,
    signal: AbortSignal,
    originPlatform?: PlatformName,
  ): Promise<void> {
    const appliedCompanies: ReportAppliedCompany[] = [];
    const notAppliedItems: ReportNotAppliedItem[] = [];
    const gateNotes: string[] = [...initialNotes];
    const platformsScanned: string[] = [];

    try {
      for (const platform of planned) {
        if (signal.aborted) {
          gateNotes.push(`Stopped before ${getPlatformAdapter(platform).name}.`);
          break;
        }
        runStatus.activePlatform = platform;
        platformsScanned.push(platform);

        if (command.kind === 'profile') {
          try {
            const res = this.hooks.executePlatformProfile
              ? await this.hooks.executePlatformProfile(user, platform, signal)
              : await this.defaultProfileStep(user, platform);
            runStatus.platformsCompleted.push({
              platform,
              status: res.ok ? 'done' : 'paused',
              detail: res.detail,
            });
            if (!res.ok) gateNotes.push(`${platform}: ${res.detail}`);
          } catch (err) {
            const detail = err instanceof Error ? err.message : 'Profile update failed.';
            runStatus.platformsCompleted.push({ platform, status: 'failed', detail });
            gateNotes.push(`${platform}: ${detail}`);
          }
        } else {
          try {
            const res = this.hooks.executePlatformApply
              ? await this.hooks.executePlatformApply(user, platform, command.limit, signal)
              : await this.defaultApplyStep(user, platform, command.limit);
            appliedCompanies.push(...res.applied);
            notAppliedItems.push(...res.notApplied);
            gateNotes.push(...res.notes);
            runStatus.platformsCompleted.push({
              platform,
              status: res.applied.length > 0 ? 'done' : 'checked',
              detail: `${res.applied.length} applied/ready, ${res.notApplied.length} skipped/failed`,
            });
          } catch (err) {
            const detail = err instanceof Error ? err.message : 'Apply step failed.';
            runStatus.platformsCompleted.push({ platform, status: 'failed', detail });
            notAppliedItems.push({
              company: getPlatformAdapter(platform).name,
              role: 'Batch run',
              location: '',
              email: '',
              phone: '',
              status: 'failed',
              reason: detail,
            });
            gateNotes.push(`${platform}: ${detail}`);
          }
        }
      }

      const stopped = signal.aborted;
      const finishedAt = new Date().toISOString();
      const summary = this.buildSummary(command, runStatus.platformsCompleted, appliedCompanies, notAppliedItems, stopped);

      const report = await this.store.createAutomationRunReport(user.id, {
        runDate: finishedAt.slice(0, 10),
        triggerType: command.kind === 'apply' ? 'manual_apply' : 'manual_scan',
        phase: stopped ? 'paused' : 'completed',
        startedAt: runStatus.startedAt ?? finishedAt,
        finishedAt,
        scanKeywords: [`/${command.kind} ${command.target}`],
        platformsScanned,
        emailsFound: 0,
        draftsAdded: 0,
        phoneLeadsSaved: 0,
        duplicatesSkipped: 0,
        appliedCount: appliedCompanies.length,
        failedCount: notAppliedItems.filter((x) => x.status === 'failed').length,
        skippedCount: notAppliedItems.filter((x) => x.status !== 'failed').length,
        dailyCapHit: false,
        appliedCompanies,
        notAppliedItems,
        gateNotes,
        summary,
      });

      runStatus.state = stopped ? 'stopped' : 'completed';
      runStatus.activePlatform = null;
      runStatus.finishedAt = finishedAt;
      runStatus.summary = summary;
      runStatus.latestReport = report;
      const notifyPlatform = originPlatform ?? planned[0];
      if (notifyPlatform && typeof this.agent.pushCommandMessage === 'function') {
        this.agent.pushCommandMessage(user.id, notifyPlatform, formatCommandReport(report));
      }
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const msg = err instanceof Error ? err.message : 'Command run failed unexpectedly.';
      runStatus.state = 'failed';
      runStatus.activePlatform = null;
      runStatus.finishedAt = finishedAt;
      runStatus.summary = `Command failed: ${msg}`;
      const notifyPlatform = originPlatform ?? planned[0];
      if (notifyPlatform && typeof this.agent.pushCommandMessage === 'function') {
        this.agent.pushCommandMessage(user.id, notifyPlatform, runStatus.summary);
      }
    } finally {
      this.activeRuns.delete(user.id);
      this.lastStatus.set(user.id, { ...runStatus, platformsCompleted: [...runStatus.platformsCompleted] });
      await this.store
        .setSchedulerRecord(
          `${COMMAND_STATE_PREFIX}${user.id}`,
          JSON.stringify(runStatus),
          '2099-12-31T00:00:00.000Z',
        )
        .catch(() => undefined);
    }
  }

  private buildSummary(
    command: Extract<CrewCommand, { kind: 'profile' | 'apply' }>,
    completed: Array<{ platform: PlatformName; status: string; detail: string }>,
    applied: ReportAppliedCompany[],
    notApplied: ReportNotAppliedItem[],
    stopped: boolean,
  ): string {
    const prefix = stopped ? 'Stopped early (partial report saved). ' : '';
    if (command.kind === 'profile') {
      const lines = completed.map((c) => `${getPlatformAdapter(c.platform).name}: ${c.detail}`);
      return `${prefix}Profile update ran on ${completed.length} platform(s). ${lines.join(' | ')}`;
    }
    const appliedList =
      applied.length > 0
        ? `Applied/ready: ${applied.map((a) => `${a.company} — ${a.role} (${a.platform})`).join(', ')}.`
        : 'No applications completed yet.';
    const skipNote = notApplied.length > 0 ? ` Not applied: ${notApplied.length}.` : '';
    return `${prefix}Checked ${completed.length} platform(s). ${appliedList}${skipNote}`;
  }

  private async defaultProfileStep(user: AuthUser, platform: PlatformName): Promise<PlatformProfileResult> {
    const snap = await this.agent.handleChat(user, platform, 'Complete my profile on this site');
    const lastAgent = [...snap.messages].reverse().find((m) => m.role === 'agent')?.text ?? 'Profile check finished.';
    return { ok: !snap.pauseReason || snap.pauseReason === 'review', detail: lastAgent.slice(0, 220) };
  }

  private async defaultApplyStep(user: AuthUser, platform: PlatformName, limit: number): Promise<PlatformApplyResult> {
    const snap = await this.agent.handleChat(
      user,
      platform,
      `apply to ${limit} jobs related to my profile`,
    );
    const allJobs = await this.store.listJobs(user, { platform });
    const recent = allJobs.slice(0, limit);
    const applied: ReportAppliedCompany[] = [];
    const notApplied: ReportNotAppliedItem[] = [];
    const notes: string[] = [];

    if (snap.pauseReason) {
      notes.push(`${getPlatformAdapter(platform).name}: paused (${snap.pauseReason}) — ${snap.pauseMessage ?? ''}`);
    }

    for (const j of recent) {
      if (j.status === 'applied' || j.status === 'waiting_review' || j.status === 'needs_confirmation') {
        applied.push({
          email: '',
          company: j.company,
          role: `${j.title} [${j.status}]`,
          location: j.location,
          platform,
          sourceUrl: j.jobUrl,
          sentAt: j.updatedAt || new Date().toISOString(),
          resumeName: '',
        });
      } else {
        notApplied.push({
          company: j.company,
          role: j.title,
          location: j.location,
          email: '',
          phone: '',
          status: j.status,
          reason: j.notes || `Status: ${j.status}`,
        });
      }
    }
    return { applied, notApplied, notes };
  }
}
