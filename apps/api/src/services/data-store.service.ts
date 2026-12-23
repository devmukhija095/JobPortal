import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { env, isSupabaseConfigured } from '../config/env.js';
import {
  PLATFORM_IDS,
  type AgentConfigView,
  type AgentProviderId,
  type AgentTrainedAnswer,
  type AgentUserConfigStored,
  type ApplyEvent,
  type ApplyRun,
  type AuthUser,
  type AutomationPhase,
  type AutomationRunReport,
  type AutomationTriggerType,
  type CandidateProfile,
  type DecryptedEmailOutreachSettings,
  type EmailOutreachItem,
  type EmailOutreachSettingsStored,
  type EmailOutreachSettingsView,
  type EmailOutreachSourceType,
  type EmailOutreachStatus,
  type EmailSendMode,
  type JobOpening,
  type JobStatus,
  type PhoneLeadStatus,
  type PhoneOutreachLead,
  type PlatformConnection,
  type PlatformName,
  type ReportAppliedCompany,
  type ReportNotAppliedItem,
} from '../types.js';
import {
  DEFAULT_AUTOMATION_TIMEZONE,
  DEFAULT_OUTREACH_BODY,
  DEFAULT_OUTREACH_SUBJECT,
  decryptSecret,
  defaultEmailOutreachSettingsView,
  defaultProfile,
  encryptSecret,
  hashPassword,
  mapAutomationRunReportRow,
  mapEmailOutreachItemRow,
  mapEmailOutreachSettingsView,
  mapEventRow,
  mapJobRow,
  mapPhoneOutreachLeadRow,
  mapProfileRow,
  mapRunRow,
  mapTrainedAnswerRow,
  maskSecret,
  normalizeAgentProvider,
  normalizeAutomationPhase,
  normalizeEmailSendMode,
  normalizePlatform,
  normalizePlatformsArray,
  normalizeReplyStatus,
  normalizeStringArray,
  signAuthToken,
  toIsoString,
  verifyAuthToken,
  verifyPassword,
  type PortalStorageState,
  type StorageMode,
} from './data-store.helpers.js';
import { PostgresStoreService, type PgPoolLike } from './postgres-store.service.js';

export type { PortalStorageState, StorageMode } from './data-store.helpers.js';

interface LocalUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}

interface LocalSchedulerLock {
  lockKey: string;
  ownerId: string;
  expiresAt: string;
}

interface LocalDbSchema {
  users: LocalUserRecord[];
  profiles: CandidateProfile[];
  platformConnections: PlatformConnection[];
  jobs: JobOpening[];
  runs: ApplyRun[];
  events: ApplyEvent[];
  agentConfigs?: AgentUserConfigStored[];
  trainedAnswers?: AgentTrainedAnswer[];
  emailOutreachSettings?: EmailOutreachSettingsStored[];
  emailOutreachItems?: EmailOutreachItem[];
  phoneOutreachLeads?: PhoneOutreachLead[];
  automationRunReports?: AutomationRunReport[];
  schedulerLocks?: LocalSchedulerLock[];
}

const EMPTY_DB: LocalDbSchema = {
  users: [],
  profiles: [],
  platformConnections: [],
  jobs: [],
  runs: [],
  events: [],
  agentConfigs: [],
  trainedAnswers: [],
  emailOutreachSettings: [],
  emailOutreachItems: [],
  phoneOutreachLeads: [],
  automationRunReports: [],
  schedulerLocks: [],
};

export class DataStoreService {
  readonly dataDir: string;
  private readonly postgres: PostgresStoreService | null;
  private writeLock: Promise<void> = Promise.resolve();

  constructor(options: { dataDir?: string; databaseUrl?: string; pgPool?: PgPoolLike } = {}) {
    this.dataDir = options.dataDir ?? env.LOCAL_DATA_DIR;
    const dbUrl = (options.databaseUrl ?? env.DATABASE_URL ?? '').trim();
    this.postgres = options.pgPool || dbUrl ? new PostgresStoreService({ databaseUrl: dbUrl || 'postgres://localhost/applypilot', pool: options.pgPool }) : null;
  }

  get mode(): StorageMode {
    if (isSupabaseConfigured()) return 'supabase';
    if (this.postgres) return 'postgres';
    return 'local';
  }

  async init(): Promise<void> {
    if (this.postgres) {
      await this.postgres.ensureReady();
    }
  }

  async close(): Promise<void> {
    if (this.postgres) {
      await this.postgres.close();
    }
  }

  private get storePath(): string {
    return path.join(this.dataDir, 'store.json');
  }

  getSessionFilePath(userId: string, platform: PlatformName): string {
    if (this.mode !== 'local') {
      return path.join(os.tmpdir(), 'applypilot-runtime', 'sessions', userId, `${platform}.json`);
    }
    return path.join(this.dataDir, 'sessions', userId, `${platform}.json`);
  }

  getSessionProfileDir(userId: string, platform: PlatformName): string {
    if (this.mode !== 'local') {
      return path.join(
        os.tmpdir(),
        'applypilot-runtime',
        'profiles',
        userId,
        `${platform}-profile`,
      );
    }
    return path.join(this.dataDir, 'sessions', userId, `${platform}-profile`);
  }

  private getLocalResumeDir(userId: string): string {
    if (this.mode !== 'local') {
      return path.join(os.tmpdir(), 'applypilot-runtime', 'resumes', userId);
    }
    return path.join(this.dataDir, 'resumes', userId);
  }

  private createAnonSupabase(): SupabaseClient {
    return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  private createUserSupabase(accessToken: string): SupabaseClient {
    return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
  }

  private createServiceSupabase(): SupabaseClient {
    const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;
    return createClient(env.SUPABASE_URL, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  private async readLocalDb(): Promise<LocalDbSchema> {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<LocalDbSchema>;
      return {
        users: parsed.users ?? [],
        profiles: parsed.profiles ?? [],
        platformConnections: parsed.platformConnections ?? [],
        jobs: parsed.jobs ?? [],
        runs: parsed.runs ?? [],
        events: parsed.events ?? [],
        agentConfigs: parsed.agentConfigs ?? [],
        trainedAnswers: parsed.trainedAnswers ?? [],
        emailOutreachSettings: parsed.emailOutreachSettings ?? [],
        emailOutreachItems: parsed.emailOutreachItems ?? [],
        phoneOutreachLeads: parsed.phoneOutreachLeads ?? [],
        automationRunReports: parsed.automationRunReports ?? [],
        schedulerLocks: parsed.schedulerLocks ?? [],
      };
    } catch {
      return structuredClone(EMPTY_DB);
    }
  }

  private async mutateLocalDb<T>(fn: (db: LocalDbSchema) => T | Promise<T>): Promise<T> {
    let result!: T;
    const next = this.writeLock.then(async () => {
      const db = await this.readLocalDb();
      result = await fn(db);
      await fs.mkdir(this.dataDir, { recursive: true });
      const payload = JSON.stringify(db, null, 2);
      const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
      await fs.writeFile(tmpPath, payload, 'utf8');

      let renamed = false;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await fs.rename(tmpPath, this.storePath);
          renamed = true;
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException | undefined)?.code;
          if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
            await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
            continue;
          }
          throw err;
        }
      }
      if (!renamed) {
        await fs.writeFile(this.storePath, payload, 'utf8');
        await fs.unlink(tmpPath).catch(() => undefined);
      }
    });
    this.writeLock = next.catch(() => undefined);
    await next;
    return result;
  }

  // ---- Authentication ----

  async signUp(
    email: string,
    password: string,
  ): Promise<{ user: AuthUser | null; needsEmailConfirmation: boolean }> {
    const cleanEmail = email.trim().toLowerCase();
    if (this.mode === 'supabase') {
      const sb = this.createAnonSupabase();
      const { data, error } = await sb.auth.signUp({ email: cleanEmail, password });
      if (error) throw new Error(error.message);
      if (!data.user) throw new Error('Failed to create user');
      if (!data.session) {
        return { user: null, needsEmailConfirmation: true };
      }
      return {
        user: {
          id: data.user.id,
          email: data.user.email ?? cleanEmail,
          accessToken: data.session.access_token,
        },
        needsEmailConfirmation: false,
      };
    }
    if (this.mode === 'postgres') {
      return this.postgres!.signUp(cleanEmail, password);
    }

    const userRecord = await this.mutateLocalDb((db) => {
      if (db.users.some((u) => u.email === cleanEmail)) {
        throw new Error('An account with this email already exists');
      }
      const created: LocalUserRecord = {
        id: crypto.randomUUID(),
        email: cleanEmail,
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString(),
      };
      db.users.push(created);
      db.profiles.push(defaultProfile(created.id, created.email));
      return created;
    });

    return {
      user: {
        id: userRecord.id,
        email: userRecord.email,
        accessToken: signAuthToken(userRecord.id, userRecord.email),
      },
      needsEmailConfirmation: false,
    };
  }

  async login(email: string, password: string): Promise<AuthUser> {
    const cleanEmail = email.trim().toLowerCase();
    if (this.mode === 'supabase') {
      const sb = this.createAnonSupabase();
      const { data, error } = await sb.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error || !data.session || !data.user) {
        throw new Error(error?.message ?? 'Invalid email or password');
      }
      return {
        id: data.user.id,
        email: data.user.email ?? cleanEmail,
        accessToken: data.session.access_token,
      };
    }
    if (this.mode === 'postgres') {
      return this.postgres!.login(cleanEmail, password);
    }

    const db = await this.readLocalDb();
    const found = db.users.find((u) => u.email === cleanEmail);
    if (!found || !verifyPassword(password, found.passwordHash)) {
      throw new Error('Invalid email or password');
    }
    return {
      id: found.id,
      email: found.email,
      accessToken: signAuthToken(found.id, found.email),
    };
  }

  async verifyToken(token: string): Promise<AuthUser | null> {
    if (!token) return null;
    if (this.mode === 'supabase') {
      const sb = this.createAnonSupabase();
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data.user) return null;
      return {
        id: data.user.id,
        email: data.user.email ?? '',
        accessToken: token,
      };
    }
    if (this.mode === 'postgres') {
      return this.postgres!.verifyToken(token);
    }

    const verified = verifyAuthToken(token);
    if (!verified) return null;
    const db = await this.readLocalDb();
    const exists = db.users.some((u) => u.id === verified.id);
    if (!exists) return null;
    return { id: verified.id, email: verified.email, accessToken: token };
  }

  // ---- Profiles & Resume ----

  async getProfile(user: AuthUser): Promise<CandidateProfile> {
    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { data, error } = await sb
        .from('profiles')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (data) return mapProfileRow(data as Record<string, unknown>);
      const fresh = defaultProfile(user.id, user.email);
      const { error: insertErr } = await sb.from('profiles').upsert({
        user_id: fresh.userId,
        email: fresh.email,
      });
      if (insertErr) throw new Error(insertErr.message);
      return fresh;
    }
    if (this.mode === 'postgres') {
      return this.postgres!.getProfile(user);
    }

    const db = await this.readLocalDb();
    const existing = db.profiles.find((p) => p.userId === user.id);
    const defaults = defaultProfile(user.id, user.email);
    return existing ? { ...defaults, ...existing } : defaults;
  }

  async upsertProfile(
    user: AuthUser,
    patch: Partial<Omit<CandidateProfile, 'userId' | 'updatedAt'>>,
  ): Promise<CandidateProfile> {
    if (this.mode === 'postgres') {
      return this.postgres!.upsertProfile(user, patch);
    }
    const current = await this.getProfile(user);
    const merged: CandidateProfile = {
      ...current,
      ...patch,
      userId: user.id,
      updatedAt: new Date().toISOString(),
    };

    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { data, error } = await sb
        .from('profiles')
        .upsert({
          user_id: user.id,
          full_name: merged.fullName,
          email: merged.email,
          phone: merged.phone,
          location: merged.location,
          date_of_birth: merged.dateOfBirth,
          gender: merged.gender,
          nationality: merged.nationality,
          languages_known: merged.languagesKnown,
          street_address: merged.streetAddress,
          state: merged.state,
          country: merged.country,
          postal_code: merged.postalCode,
          headline: merged.headline,
          current_company: merged.currentCompany,
          years_experience: merged.yearsExperience,
          skills: merged.skills,
          current_ctc: merged.currentCtc,
          expected_ctc: merged.expectedCtc,
          notice_period: merged.noticePeriod,
          highest_degree: merged.highestDegree,
          field_of_study: merged.fieldOfStudy,
          university: merged.university,
          graduation_year: merged.graduationYear,
          cgpa_or_percentage: merged.cgpaOrPercentage,
          work_authorization: merged.workAuthorization,
          requires_sponsorship: merged.requiresSponsorship,
          willing_to_relocate: merged.willingToRelocate,
          work_mode_preference: merged.workModePreference,
          disability_status: merged.disabilityStatus,
          veteran_status: merged.veteranStatus,
          linkedin_url: merged.linkedinUrl,
          github_url: merged.githubUrl,
          portfolio_url: merged.portfolioUrl,
          summary: merged.summary,
          achievements: merged.achievements,
          preferred_roles: merged.preferredRoles,
          preferred_locations: merged.preferredLocations,
          resume_path: merged.resumePath,
          resume_filename: merged.resumeFilename,
          resume_mime: merged.resumeMime,
          resume_size: merged.resumeSize,
          updated_at: merged.updatedAt,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return mapProfileRow(data as Record<string, unknown>);
    }

    await this.mutateLocalDb((db) => {
      const idx = db.profiles.findIndex((p) => p.userId === user.id);
      if (idx >= 0) db.profiles[idx] = merged;
      else db.profiles.push(merged);
    });
    return merged;
  }

  async saveResume(
    user: AuthUser,
    file: { filename: string; mimeType: string; buffer: Buffer },
  ): Promise<CandidateProfile> {
    const safeName = path.basename(file.filename).replace(/[^a-zA-Z0-9._-]/g, '_') || 'resume.pdf';

    if (this.mode === 'postgres') {
      return this.postgres!.saveResumeFile(user, {
        safeName,
        mimeType: file.mimeType,
        buffer: file.buffer,
      });
    }

    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const objectKey = `${user.id}/${safeName}`;
      const { error } = await sb.storage
        .from(env.SUPABASE_RESUME_BUCKET)
        .upload(objectKey, file.buffer, {
          contentType: file.mimeType,
          upsert: true,
        });
      if (error) throw new Error(`Resume upload failed: ${error.message}`);
      return this.upsertProfile(user, {
        resumePath: objectKey,
        resumeFilename: safeName,
        resumeMime: file.mimeType,
        resumeSize: file.buffer.length,
      });
    }

    const localDir = this.getLocalResumeDir(user.id);
    await fs.mkdir(localDir, { recursive: true });
    const localFilePath = path.join(localDir, safeName);
    await fs.writeFile(localFilePath, file.buffer);

    return this.upsertProfile(user, {
      resumePath: localFilePath,
      resumeFilename: safeName,
      resumeMime: file.mimeType,
      resumeSize: file.buffer.length,
    });
  }

  async getLocalResumeForPlaywright(user: AuthUser): Promise<string | null> {
    const resume = await this.readResumeBuffer(user);
    if (!resume) return null;
    const scratchDir = this.getLocalResumeDir(user.id);
    await fs.mkdir(scratchDir, { recursive: true });
    const scratchPath = path.join(scratchDir, resume.filename);
    await fs.writeFile(scratchPath, resume.buffer);
    return scratchPath;
  }

  async readResumeBuffer(
    user: AuthUser,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
    if (this.mode === 'postgres') {
      return this.postgres!.readResumeFile(user.id);
    }

    const profile = await this.getProfile(user);
    if (!profile.resumeFilename) return null;

    if (this.mode === 'supabase' && profile.resumePath) {
      const sb = this.createUserSupabase(user.accessToken);
      const { data, error } = await sb.storage
        .from(env.SUPABASE_RESUME_BUCKET)
        .download(profile.resumePath);
      if (error || !data) return null;
      return {
        buffer: Buffer.from(await data.arrayBuffer()),
        filename: profile.resumeFilename,
        mimeType: profile.resumeMime || 'application/octet-stream',
      };
    }

    const localPath = path.join(this.getLocalResumeDir(user.id), profile.resumeFilename);
    try {
      const buffer = await fs.readFile(localPath);
      return {
        buffer,
        filename: profile.resumeFilename,
        mimeType: profile.resumeMime || 'application/octet-stream',
      };
    } catch {
      return null;
    }
  }

  // ---- Platform Connections & DB Portal Sessions ----

  private async hasSavedSessionFile(userId: string, platform: PlatformName): Promise<boolean> {
    if (this.mode !== 'local') return false;
    try {
      await fs.access(this.getSessionFilePath(userId, platform));
      return true;
    } catch {
      return false;
    }
  }

  async savePortalSessionState(
    user: AuthUser,
    platform: PlatformName,
    state: PortalStorageState,
  ): Promise<void> {
    const now = new Date().toISOString();
    if (this.mode === 'postgres') {
      await this.postgres!.savePortalSession(user, platform, state);
      await this.postgres!.upsertPlatformConnection(user, platform, {
        sessionSaved: true,
        lastUsedAt: now,
      });
      return;
    }

    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      await sb.from('portal_sessions').upsert(
        {
          user_id: user.id,
          platform,
          storage_state: state,
          updated_at: now,
        },
        { onConflict: 'user_id,platform' },
      );
      await this.upsertPlatformConnection(user, platform, {
        sessionSaved: true,
        lastUsedAt: now,
      });
      return;
    }

    const sessionPath = this.getSessionFilePath(user.id, platform);
    await fs.mkdir(path.dirname(sessionPath), { recursive: true });
    await fs.writeFile(sessionPath, JSON.stringify(state), 'utf8');
    await this.upsertPlatformConnection(user, platform, {
      sessionSaved: true,
      lastUsedAt: now,
    });
  }

  async loadPortalSessionState(
    user: AuthUser,
    platform: PlatformName,
  ): Promise<PortalStorageState | null> {
    if (this.mode === 'postgres') {
      return this.postgres!.loadPortalSession(user.id, platform);
    }

    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { data } = await sb
        .from('portal_sessions')
        .select('storage_state')
        .eq('user_id', user.id)
        .eq('platform', platform)
        .maybeSingle();
      const raw = data?.storage_state as PortalStorageState | undefined;
      return raw && Array.isArray(raw.cookies) ? raw : null;
    }

    try {
      const raw = await fs.readFile(this.getSessionFilePath(user.id, platform), 'utf8');
      const parsed = JSON.parse(raw) as PortalStorageState;
      return Array.isArray(parsed.cookies) ? parsed : null;
    } catch {
      return null;
    }
  }

  async getPlatforms(user: AuthUser): Promise<PlatformConnection[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.getPlatforms(user);
    }
    const defaults: readonly PlatformName[] = PLATFORM_IDS;
    let rows: PlatformConnection[] = [];

    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { data, error } = await sb
        .from('platform_connections')
        .select('*')
        .eq('user_id', user.id);
      if (error) throw new Error(error.message);
      rows = (data ?? []).map((r) => ({
        userId: String(r.user_id),
        platform: normalizePlatform(r.platform),
        isSelected: Boolean(r.is_selected),
        sessionSaved: Boolean(r.session_saved),
        lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
      }));
    } else {
      const db = await this.readLocalDb();
      rows = db.platformConnections.filter((p) => p.userId === user.id);
    }

    const result: PlatformConnection[] = [];
    for (const platform of defaults) {
      const existing = rows.find((r) => r.platform === platform);
      const fileExists = await this.hasSavedSessionFile(user.id, platform);
      result.push({
        userId: user.id,
        platform,
        isSelected: existing?.isSelected ?? false,
        sessionSaved: existing?.sessionSaved || fileExists,
        lastUsedAt: existing?.lastUsedAt ?? null,
      });
    }
    return result;
  }

  async upsertPlatformConnection(
    user: AuthUser,
    platform: PlatformName,
    patch: { isSelected?: boolean; sessionSaved?: boolean; lastUsedAt?: string | null },
  ): Promise<PlatformConnection[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.upsertPlatformConnection(user, platform, patch);
    }
    const platforms: readonly PlatformName[] = PLATFORM_IDS;
    const now = new Date().toISOString();

    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      if (patch.isSelected) {
        for (const p of platforms) {
          await sb.from('platform_connections').upsert(
            {
              user_id: user.id,
              platform: p,
              is_selected: p === platform,
              ...(p === platform && patch.sessionSaved !== undefined
                ? { session_saved: patch.sessionSaved }
                : {}),
              ...(p === platform && patch.lastUsedAt !== undefined
                ? { last_used_at: patch.lastUsedAt }
                : {}),
              updated_at: now,
            },
            { onConflict: 'user_id,platform' },
          );
        }
      } else {
        await sb.from('platform_connections').upsert(
          {
            user_id: user.id,
            platform,
            ...(patch.sessionSaved !== undefined ? { session_saved: patch.sessionSaved } : {}),
            ...(patch.lastUsedAt !== undefined ? { last_used_at: patch.lastUsedAt } : {}),
            updated_at: now,
          },
          { onConflict: 'user_id,platform' },
        );
      }
      return this.getPlatforms(user);
    }

    await this.mutateLocalDb((db) => {
      for (const p of platforms) {
        let entry = db.platformConnections.find(
          (c) => c.userId === user.id && c.platform === p,
        );
        if (!entry) {
          entry = {
            userId: user.id,
            platform: p,
            isSelected: false,
            sessionSaved: false,
            lastUsedAt: null,
          };
          db.platformConnections.push(entry);
        }
        if (patch.isSelected) {
          entry.isSelected = p === platform;
        }
        if (p === platform) {
          if (patch.sessionSaved !== undefined) entry.sessionSaved = patch.sessionSaved;
          if (patch.lastUsedAt !== undefined) entry.lastUsedAt = patch.lastUsedAt;
        }
      }
    });

    return this.getPlatforms(user);
  }

  // ---- Job Openings ----

  async listJobs(
    user: AuthUser,
    filters: { platform?: PlatformName; status?: JobStatus } = {},
  ): Promise<JobOpening[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.listJobs(user, filters);
    }
    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      let q = sb
        .from('job_openings')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (filters.platform) q = q.eq('platform', filters.platform);
      if (filters.status) q = q.eq('status', filters.status);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => mapJobRow(r as Record<string, unknown>));
    }

    const db = await this.readLocalDb();
    return db.jobs
      .filter(
        (j) =>
          j.userId === user.id &&
          (!filters.platform || j.platform === filters.platform) &&
          (!filters.status || j.status === filters.status),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getJob(user: AuthUser, jobId: string): Promise<JobOpening | null> {
    if (this.mode === 'postgres') {
      return this.postgres!.getJob(user, jobId);
    }
    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { data, error } = await sb
        .from('job_openings')
        .select('*')
        .eq('id', jobId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? mapJobRow(data as Record<string, unknown>) : null;
    }

    const db = await this.readLocalDb();
    return db.jobs.find((j) => j.id === jobId && j.userId === user.id) ?? null;
  }

  async createJobs(
    user: AuthUser,
    items: Array<{
      platform: PlatformName;
      title: string;
      company?: string;
      location?: string;
      salary?: string;
      recruiterContact?: string;
      jobUrl: string;
      externalId?: string;
      description?: string;
      status?: JobStatus;
      notes?: string;
    }>,
  ): Promise<JobOpening[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.createJobs(user, items);
    }
    const existing = await this.listJobs(user);
    const existingUrls = new Set(existing.map((j) => `${j.platform}:${j.jobUrl}`));
    const now = new Date().toISOString();

    const freshItems = items.filter((item) => {
      const key = `${item.platform}:${item.jobUrl}`;
      if (existingUrls.has(key)) return false;
      existingUrls.add(key);
      return true;
    });

    if (freshItems.length === 0) return [];

    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const payload = freshItems.map((item) => ({
        user_id: user.id,
        platform: item.platform,
        title: item.title,
        company: item.company ?? '',
        location: item.location ?? '',
        salary: item.salary ?? '',
        recruiter_contact: item.recruiterContact ?? '',
        job_url: item.jobUrl,
        external_id: item.externalId ?? '',
        description: item.description ?? '',
        status: item.status ?? 'queued',
        notes: item.notes ?? '',
        created_at: now,
        updated_at: now,
      }));
      const { data, error } = await sb.from('job_openings').insert(payload).select('*');
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => mapJobRow(r as Record<string, unknown>));
    }

    const created: JobOpening[] = freshItems.map((item) => ({
      id: crypto.randomUUID(),
      userId: user.id,
      platform: item.platform,
      title: item.title,
      company: item.company ?? '',
      location: item.location ?? '',
      salary: item.salary ?? '',
      recruiterContact: item.recruiterContact ?? '',
      jobUrl: item.jobUrl,
      externalId: item.externalId ?? '',
      description: item.description ?? '',
      status: item.status ?? 'queued',
      notes: item.notes ?? '',
      appliedAt: null,
      createdAt: now,
      updatedAt: now,
    }));

    await this.mutateLocalDb((db) => {
      db.jobs.push(...created);
    });
    return created;
  }

  async updateJob(
    user: AuthUser,
    jobId: string,
    patch: Partial<
      Pick<
        JobOpening,
        'status' | 'notes' | 'title' | 'company' | 'location' | 'recruiterContact' | 'appliedAt'
      >
    >,
  ): Promise<JobOpening | null> {
    if (this.mode === 'postgres') {
      return this.postgres!.updateJob(user, jobId, patch);
    }
    const now = new Date().toISOString();
    const appliedAt =
      patch.status === 'applied' ? (patch.appliedAt ?? now) : patch.appliedAt;

    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const updates: Record<string, unknown> = { updated_at: now };
      if (patch.status !== undefined) updates.status = patch.status;
      if (patch.notes !== undefined) updates.notes = patch.notes;
      if (patch.title !== undefined) updates.title = patch.title;
      if (patch.company !== undefined) updates.company = patch.company;
      if (patch.location !== undefined) updates.location = patch.location;
      if (patch.recruiterContact !== undefined) updates.recruiter_contact = patch.recruiterContact;
      if (appliedAt !== undefined) updates.applied_at = appliedAt;

      const { data, error } = await sb
        .from('job_openings')
        .update(updates)
        .eq('id', jobId)
        .eq('user_id', user.id)
        .select('*')
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? mapJobRow(data as Record<string, unknown>) : null;
    }

    return this.mutateLocalDb((db) => {
      const job = db.jobs.find((j) => j.id === jobId && j.userId === user.id);
      if (!job) return null;
      if (patch.status !== undefined) job.status = patch.status;
      if (patch.notes !== undefined) job.notes = patch.notes;
      if (patch.title !== undefined) job.title = patch.title;
      if (patch.company !== undefined) job.company = patch.company;
      if (patch.location !== undefined) job.location = patch.location;
      if (patch.recruiterContact !== undefined) job.recruiterContact = patch.recruiterContact;
      if (appliedAt !== undefined) job.appliedAt = appliedAt;
      job.updatedAt = now;
      return job;
    });
  }

  async deleteJob(user: AuthUser, jobId: string): Promise<boolean> {
    if (this.mode === 'postgres') {
      return this.postgres!.deleteJob(user, jobId);
    }
    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { error, count } = await sb
        .from('job_openings')
        .delete({ count: 'exact' })
        .eq('id', jobId)
        .eq('user_id', user.id);
      if (error) throw new Error(error.message);
      return (count ?? 0) > 0;
    }

    return this.mutateLocalDb((db) => {
      const before = db.jobs.length;
      db.jobs = db.jobs.filter((j) => !(j.id === jobId && j.userId === user.id));
      return db.jobs.length !== before;
    });
  }

  // ---- Apply Runs & Events ----

  async createRun(user: AuthUser, platform: PlatformName, totalJobs: number): Promise<ApplyRun> {
    if (this.mode === 'postgres') {
      return this.postgres!.createRun(user, platform, totalJobs);
    }
    const now = new Date().toISOString();
    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { data, error } = await sb
        .from('apply_runs')
        .insert({
          user_id: user.id,
          platform,
          status: 'running',
          total_jobs: totalJobs,
          started_at: now,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return mapRunRow(data as Record<string, unknown>);
    }

    const run: ApplyRun = {
      id: crypto.randomUUID(),
      userId: user.id,
      platform,
      status: 'running',
      totalJobs,
      completedJobs: 0,
      appliedCount: 0,
      captchaPausedCount: 0,
      currentJobId: null,
      startedAt: now,
      finishedAt: null,
    };
    await this.mutateLocalDb((db) => {
      db.runs.push(run);
    });
    return run;
  }

  async updateRun(user: AuthUser, runId: string, patch: Partial<ApplyRun>): Promise<ApplyRun | null> {
    if (this.mode === 'postgres') {
      return this.postgres!.updateRun(user, runId, patch);
    }
    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const updates: Record<string, unknown> = {};
      if (patch.status !== undefined) updates.status = patch.status;
      if (patch.completedJobs !== undefined) updates.completed_jobs = patch.completedJobs;
      if (patch.appliedCount !== undefined) updates.applied_count = patch.appliedCount;
      if (patch.captchaPausedCount !== undefined)
        updates.captcha_paused_count = patch.captchaPausedCount;
      if (patch.currentJobId !== undefined) updates.current_job_id = patch.currentJobId;
      if (patch.finishedAt !== undefined) updates.finished_at = patch.finishedAt;
      const { data, error } = await sb
        .from('apply_runs')
        .update(updates)
        .eq('id', runId)
        .eq('user_id', user.id)
        .select('*')
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? mapRunRow(data as Record<string, unknown>) : null;
    }

    return this.mutateLocalDb((db) => {
      const run = db.runs.find((r) => r.id === runId && r.userId === user.id);
      if (!run) return null;
      Object.assign(run, patch);
      return run;
    });
  }

  async addRunEvent(
    user: AuthUser,
    input: {
      runId: string;
      jobId?: string | null;
      level: ApplyEvent['level'];
      eventType: string;
      message: string;
    },
  ): Promise<ApplyEvent> {
    if (this.mode === 'postgres') {
      return this.postgres!.addRunEvent(user, input);
    }
    const now = new Date().toISOString();
    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { data, error } = await sb
        .from('apply_events')
        .insert({
          run_id: input.runId,
          job_id: input.jobId ?? null,
          user_id: user.id,
          level: input.level,
          event_type: input.eventType,
          message: input.message,
          created_at: now,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return mapEventRow(data as Record<string, unknown>);
    }

    const evt: ApplyEvent = {
      id: crypto.randomUUID(),
      runId: input.runId,
      jobId: input.jobId ?? null,
      userId: user.id,
      level: input.level,
      eventType: input.eventType,
      message: input.message,
      createdAt: now,
    };
    await this.mutateLocalDb((db) => {
      db.events.push(evt);
      if (db.events.length > 1000) {
        db.events = db.events.slice(-1000);
      }
    });
    return evt;
  }

  async listRecentRuns(user: AuthUser, limit = 10): Promise<ApplyRun[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.listRecentRuns(user, limit);
    }
    if (this.mode === 'supabase') {
      const sb = this.createUserSupabase(user.accessToken);
      const { data, error } = await sb
        .from('apply_runs')
        .select('*')
        .eq('user_id', user.id)
        .order('started_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => mapRunRow(r as Record<string, unknown>));
    }

    const db = await this.readLocalDb();
    return db.runs
      .filter((r) => r.userId === user.id)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit);
  }

  // ---- Per-User AI Agent Provider & Encrypted API Key Config ----

  async getAgentConfigView(userId: string): Promise<AgentConfigView> {
    if (this.mode === 'postgres') {
      return this.postgres!.getAgentConfigView(userId);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data } = await sb
        .from('agent_configs')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (!data) {
        return {
          provider: 'builtin',
          model: '',
          baseUrl: '',
          hasApiKey: false,
          apiKeyPreview: '',
          updatedAt: new Date().toISOString(),
        };
      }
      const plain = decryptSecret(String(data.encrypted_api_key ?? ''));
      return {
        provider: normalizeAgentProvider(data.provider),
        model: String(data.model ?? ''),
        baseUrl: String(data.base_url ?? ''),
        hasApiKey: Boolean(plain),
        apiKeyPreview: maskSecret(plain),
        updatedAt: toIsoString(data.updated_at),
      };
    }

    const db = await this.readLocalDb();
    const found = (db.agentConfigs ?? []).find((c) => c.userId === userId);
    if (!found) {
      return {
        provider: 'builtin',
        model: '',
        baseUrl: '',
        hasApiKey: false,
        apiKeyPreview: '',
        updatedAt: new Date().toISOString(),
      };
    }
    const plain = decryptSecret(found.encryptedApiKey);
    return {
      provider: found.provider,
      model: found.model,
      baseUrl: found.baseUrl,
      hasApiKey: Boolean(plain),
      apiKeyPreview: maskSecret(plain),
      updatedAt: found.updatedAt,
    };
  }

  async getDecryptedAgentConfig(
    userId: string,
  ): Promise<{ provider: AgentProviderId; model: string; baseUrl: string; apiKey: string }> {
    if (this.mode === 'postgres') {
      return this.postgres!.getDecryptedAgentConfig(userId);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data } = await sb
        .from('agent_configs')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (!data) return { provider: 'builtin', model: '', baseUrl: '', apiKey: '' };
      return {
        provider: normalizeAgentProvider(data.provider),
        model: String(data.model ?? ''),
        baseUrl: String(data.base_url ?? ''),
        apiKey: decryptSecret(String(data.encrypted_api_key ?? '')),
      };
    }

    const db = await this.readLocalDb();
    const found = (db.agentConfigs ?? []).find((c) => c.userId === userId);
    if (!found) {
      return { provider: 'builtin', model: '', baseUrl: '', apiKey: '' };
    }
    return {
      provider: found.provider,
      model: found.model,
      baseUrl: found.baseUrl,
      apiKey: decryptSecret(found.encryptedApiKey),
    };
  }

  async saveAgentConfig(
    userId: string,
    input: {
      provider: AgentProviderId;
      model?: string;
      baseUrl?: string;
      apiKey?: string;
      clearKey?: boolean;
    },
  ): Promise<AgentConfigView> {
    if (this.mode === 'postgres') {
      return this.postgres!.saveAgentConfig(userId, input);
    }
    const now = new Date().toISOString();
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data: existing } = await sb
        .from('agent_configs')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      let encryptedApiKey = String(existing?.encrypted_api_key ?? '');
      if (input.clearKey) {
        encryptedApiKey = '';
      } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
        encryptedApiKey = encryptSecret(input.apiKey.trim());
      }
      const model = input.model !== undefined ? input.model.trim() : String(existing?.model ?? '');
      const baseUrl = input.baseUrl !== undefined ? input.baseUrl.trim() : String(existing?.base_url ?? '');
      await sb.from('agent_configs').upsert({
        user_id: userId,
        provider: input.provider,
        model,
        base_url: baseUrl,
        encrypted_api_key: encryptedApiKey,
        updated_at: now,
      });
      const plain = decryptSecret(encryptedApiKey);
      return {
        provider: input.provider,
        model,
        baseUrl,
        hasApiKey: Boolean(plain),
        apiKeyPreview: maskSecret(plain),
        updatedAt: now,
      };
    }

    return this.mutateLocalDb((db) => {
      const list = db.agentConfigs ?? (db.agentConfigs = []);
      let entry = list.find((c) => c.userId === userId);
      let encryptedApiKey = entry?.encryptedApiKey ?? '';
      if (input.clearKey) {
        encryptedApiKey = '';
      } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
        encryptedApiKey = encryptSecret(input.apiKey.trim());
      }

      if (!entry) {
        entry = {
          userId,
          provider: input.provider,
          model: input.model?.trim() ?? '',
          baseUrl: input.baseUrl?.trim() ?? '',
          encryptedApiKey,
          updatedAt: now,
        };
        list.push(entry);
      } else {
        entry.provider = input.provider;
        entry.model = input.model !== undefined ? input.model.trim() : entry.model;
        entry.baseUrl = input.baseUrl !== undefined ? input.baseUrl.trim() : entry.baseUrl;
        entry.encryptedApiKey = encryptedApiKey;
        entry.updatedAt = now;
      }

      const plain = decryptSecret(entry.encryptedApiKey);
      return {
        provider: entry.provider,
        model: entry.model,
        baseUrl: entry.baseUrl,
        hasApiKey: Boolean(plain),
        apiKeyPreview: maskSecret(plain),
        updatedAt: entry.updatedAt,
      };
    });
  }

  // ---- Per-User Agent Form Q&A Training Rules ----

  async listTrainedAnswers(userId: string): Promise<AgentTrainedAnswer[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.listTrainedAnswers(userId);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data } = await sb
        .from('trained_answers')
        .select('*')
        .eq('user_id', userId)
        .order('confidence', { ascending: false })
        .order('updated_at', { ascending: false });
      return (data ?? []).map((r) => mapTrainedAnswerRow(r as Record<string, unknown>));
    }

    const db = await this.readLocalDb();
    return (db.trainedAnswers ?? [])
      .filter((r) => r.userId === userId)
      .map((r) => ({
        ...r,
        platformScope: r.platformScope ?? 'global',
        confidence: typeof r.confidence === 'number' ? r.confidence : 0.7,
      }))
      .sort((a, b) => {
        const confDiff = (b.confidence ?? 0.7) - (a.confidence ?? 0.7);
        if (Math.abs(confDiff) > 0.05) return confDiff;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }

  async upsertTrainedAnswer(
    userId: string,
    input: {
      questionPattern: string;
      answer: string;
      category?: string;
      matchMode?: 'contains' | 'exact';
      platformScope?: AgentTrainedAnswer['platformScope'];
    },
  ): Promise<AgentTrainedAnswer> {
    if (this.mode === 'postgres') {
      return this.postgres!.upsertTrainedAnswer(userId, input);
    }
    const now = new Date().toISOString();
    const pattern = input.questionPattern.replace(/\s+/g, ' ').trim();
    const answer = input.answer.trim();
    const normPattern = pattern.toLowerCase();
    const scope = input.platformScope ?? 'global';
    const initialConfidence = input.category === 'learned' ? 0.55 : 0.75;

    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data: existingRows } = await sb
        .from('trained_answers')
        .select('*')
        .eq('user_id', userId)
        .eq('platform_scope', scope);
      const existing = (existingRows ?? []).find(
        (r) => String(r.question_pattern ?? '').toLowerCase() === normPattern,
      );
      if (existing) {
        const nextConf = Math.min(0.95, Number((Number(existing.confidence ?? 0.65) + 0.1).toFixed(2)));
        const { data: updated, error } = await sb
          .from('trained_answers')
          .update({
            answer,
            category: input.category?.trim() || String(existing.category ?? 'custom'),
            match_mode: input.matchMode ?? String(existing.match_mode ?? 'contains'),
            confidence: nextConf,
            updated_at: now,
          })
          .eq('id', existing.id)
          .select('*')
          .single();
        if (error) throw new Error(error.message);
        return mapTrainedAnswerRow(updated as Record<string, unknown>);
      }
      const { data: created, error } = await sb
        .from('trained_answers')
        .insert({
          id: crypto.randomUUID(),
          user_id: userId,
          question_pattern: pattern,
          answer,
          category: input.category?.trim() || 'custom',
          match_mode: input.matchMode ?? 'contains',
          platform_scope: scope,
          confidence: initialConfidence,
          hit_count: 0,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return mapTrainedAnswerRow(created as Record<string, unknown>);
    }

    return this.mutateLocalDb((db) => {
      const list = db.trainedAnswers ?? (db.trainedAnswers = []);
      let existing = list.find(
        (r) =>
          r.userId === userId &&
          r.questionPattern.toLowerCase() === normPattern &&
          (r.platformScope ?? 'global') === scope,
      );
      if (existing) {
        existing.answer = answer;
        existing.category = input.category?.trim() || existing.category;
        existing.matchMode = input.matchMode ?? existing.matchMode;
        existing.platformScope = scope;
        existing.confidence = Math.min(0.95, Number(((existing.confidence ?? 0.65) + 0.1).toFixed(2)));
        existing.updatedAt = now;
        return existing;
      }

      const created: AgentTrainedAnswer = {
        id: crypto.randomUUID(),
        userId,
        questionPattern: pattern,
        answer,
        category: input.category?.trim() || 'custom',
        matchMode: input.matchMode ?? 'contains',
        platformScope: scope,
        confidence: initialConfidence,
        hitCount: 0,
        updatedAt: now,
      };
      list.push(created);
      return created;
    });
  }

  async recordTrainedAnswerHit(userId: string, ruleId: string): Promise<void> {
    if (this.mode === 'postgres') {
      await this.postgres!.recordTrainedAnswerHit(userId, ruleId).catch(() => undefined);
      return;
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data: row } = await sb
        .from('trained_answers')
        .select('id, hit_count, confidence')
        .eq('user_id', userId)
        .eq('id', ruleId)
        .maybeSingle();
      if (row) {
        await sb
          .from('trained_answers')
          .update({
            hit_count: Number(row.hit_count ?? 0) + 1,
            confidence: Math.min(0.95, Number((Number(row.confidence ?? 0.65) + 0.05).toFixed(2))),
          })
          .eq('id', ruleId)
          .eq('user_id', userId);
      }
      return;
    }

    await this.mutateLocalDb((db) => {
      const rule = (db.trainedAnswers ?? []).find((r) => r.userId === userId && r.id === ruleId);
      if (rule) {
        rule.hitCount = (rule.hitCount ?? 0) + 1;
        rule.confidence = Math.min(0.95, Number(((rule.confidence ?? 0.65) + 0.05).toFixed(2)));
      }
    }).catch(() => undefined);
  }

  async deleteTrainedAnswer(userId: string, id: string): Promise<boolean> {
    if (this.mode === 'postgres') {
      return this.postgres!.deleteTrainedAnswer(userId, id);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { error, count } = await sb
        .from('trained_answers')
        .delete({ count: 'exact' })
        .eq('user_id', userId)
        .eq('id', id);
      if (error) throw new Error(error.message);
      return (count ?? 0) > 0;
    }

    return this.mutateLocalDb((db) => {
      const list = db.trainedAnswers ?? [];
      const before = list.length;
      db.trainedAnswers = list.filter((r) => !(r.userId === userId && r.id === id));
      return db.trainedAnswers.length !== before;
    });
  }

  // ---- Email Outreach Settings & Queue ----

  private mapLocalEmailOutreachSettingsView(
    entry: EmailOutreachSettingsStored,
    fallbackEmail: string,
  ): EmailOutreachSettingsView {
    const plainPass = decryptSecret(entry.encryptedSmtpPass);
    const fromEmail = entry.fromEmail || entry.smtpUser || fallbackEmail;
    return {
      smtpHost: entry.smtpHost,
      smtpPort: entry.smtpPort,
      smtpSecure: entry.smtpSecure,
      smtpUser: entry.smtpUser,
      hasSmtpPassword: Boolean(plainPass),
      smtpPasswordPreview: maskSecret(plainPass),
      fromName: entry.fromName,
      fromEmail,
      templateSubject: entry.templateSubject || DEFAULT_OUTREACH_SUBJECT,
      templateBody: entry.templateBody || DEFAULT_OUTREACH_BODY,
      sendMode: normalizeEmailSendMode(entry.sendMode),
      dailyLimit: entry.dailyLimit,
      minDelaySeconds: entry.minDelaySeconds,
      useLlmPersonalize: entry.useLlmPersonalize,
      attachResume: entry.attachResume,
      automationEnabled: Boolean(entry.automationEnabled),
      automationTimezone: entry.automationTimezone?.trim() || DEFAULT_AUTOMATION_TIMEZONE,
      scanStartHour: Math.max(0, Math.min(23, entry.scanStartHour ?? 4)),
      scanEndHour: Math.max(0, Math.min(23, entry.scanEndHour ?? 7)),
      automationPlatforms: normalizePlatformsArray(entry.automationPlatforms),
      automationKeywords: normalizeStringArray(entry.automationKeywords),
      automationMaxScrolls: Math.max(0, Math.min(6, entry.automationMaxScrolls ?? 3)),
      lastScanDate: entry.lastScanDate ?? '',
      lastApplyDate: entry.lastApplyDate ?? '',
      automationPhase: normalizeAutomationPhase(entry.automationPhase),
      automationStatusMessage: entry.automationStatusMessage ?? '',
      digestEmailEnabled: Boolean(entry.digestEmailEnabled),
      digestRecipientEmail: entry.digestRecipientEmail ?? '',
      imapSyncEnabled: Boolean(entry.imapSyncEnabled),
      imapHost: entry.imapHost ?? '',
      imapPort: Math.max(1, Math.min(65535, entry.imapPort ?? 993)),
      imapSecure: entry.imapSecure !== undefined ? Boolean(entry.imapSecure) : true,
      lastImapSyncAt: entry.lastImapSyncAt ?? null,
      minMatchScore: Math.max(0, Math.min(100, entry.minMatchScore ?? 0)),
      isConfigured: Boolean(entry.smtpHost && entry.smtpUser && plainPass && fromEmail),
      updatedAt: entry.updatedAt,
    };
  }

  async getEmailOutreachSettingsView(
    userId: string,
    fallbackEmail = '',
  ): Promise<EmailOutreachSettingsView> {
    if (this.mode === 'postgres') {
      return this.postgres!.getEmailOutreachSettingsView(userId, fallbackEmail);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data } = await sb
        .from('email_outreach_settings')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (!data) return defaultEmailOutreachSettingsView(fallbackEmail);
      return mapEmailOutreachSettingsView(data as Record<string, unknown>);
    }

    const db = await this.readLocalDb();
    const entry = (db.emailOutreachSettings ?? []).find((s) => s.userId === userId);
    if (!entry) return defaultEmailOutreachSettingsView(fallbackEmail);
    return this.mapLocalEmailOutreachSettingsView(entry, fallbackEmail);
  }

  async getDecryptedEmailOutreachSettings(
    userId: string,
    fallbackEmail = '',
  ): Promise<DecryptedEmailOutreachSettings> {
    if (this.mode === 'postgres') {
      return this.postgres!.getDecryptedEmailOutreachSettings(userId, fallbackEmail);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data } = await sb
        .from('email_outreach_settings')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (!data) return { ...defaultEmailOutreachSettingsView(fallbackEmail), smtpPass: '' };
      const view = mapEmailOutreachSettingsView(data as Record<string, unknown>);
      return {
        ...view,
        smtpPass: decryptSecret(String((data as Record<string, unknown>).encrypted_smtp_pass ?? '')),
      };
    }

    const db = await this.readLocalDb();
    const entry = (db.emailOutreachSettings ?? []).find((s) => s.userId === userId);
    if (!entry) return { ...defaultEmailOutreachSettingsView(fallbackEmail), smtpPass: '' };
    const view = this.mapLocalEmailOutreachSettingsView(entry, fallbackEmail);
    return {
      ...view,
      smtpPass: decryptSecret(entry.encryptedSmtpPass),
    };
  }

  async saveEmailOutreachSettings(
    userId: string,
    input: {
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
      automationEnabled?: boolean;
      automationTimezone?: string;
      scanStartHour?: number;
      scanEndHour?: number;
      automationPlatforms?: PlatformName[];
      automationKeywords?: string[];
      automationMaxScrolls?: number;
      lastScanDate?: string;
      lastApplyDate?: string;
      automationPhase?: AutomationPhase;
      automationStatusMessage?: string;
      digestEmailEnabled?: boolean;
      digestRecipientEmail?: string;
      imapSyncEnabled?: boolean;
      imapHost?: string;
      imapPort?: number;
      imapSecure?: boolean;
      lastImapSyncAt?: string | null;
      minMatchScore?: number;
    },
    fallbackEmail = '',
  ): Promise<EmailOutreachSettingsView> {
    if (this.mode === 'postgres') {
      return this.postgres!.saveEmailOutreachSettings(userId, input, fallbackEmail);
    }
    const now = new Date().toISOString();

    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data: existing } = await sb
        .from('email_outreach_settings')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      let encryptedSmtpPass = String(existing?.encrypted_smtp_pass ?? '');
      if (input.clearPassword) {
        encryptedSmtpPass = '';
      } else if (typeof input.smtpPass === 'string' && input.smtpPass.trim()) {
        encryptedSmtpPass = encryptSecret(input.smtpPass.trim());
      }
      const smtpHost =
        input.smtpHost !== undefined ? input.smtpHost.trim() : String(existing?.smtp_host ?? '');
      const smtpPort =
        input.smtpPort !== undefined ? input.smtpPort : Number(existing?.smtp_port ?? 465) || 465;
      const smtpSecure =
        input.smtpSecure !== undefined
          ? input.smtpSecure
          : existing
            ? Boolean(existing.smtp_secure)
            : true;
      const smtpUser =
        input.smtpUser !== undefined
          ? input.smtpUser.trim()
          : String(existing?.smtp_user ?? fallbackEmail);
      const fromName =
        input.fromName !== undefined ? input.fromName.trim() : String(existing?.from_name ?? '');
      const fromEmail =
        input.fromEmail !== undefined
          ? input.fromEmail.trim()
          : String(existing?.from_email ?? (smtpUser || fallbackEmail));
      const templateSubject =
        input.templateSubject !== undefined
          ? input.templateSubject.trim() || DEFAULT_OUTREACH_SUBJECT
          : String(existing?.template_subject ?? '') || DEFAULT_OUTREACH_SUBJECT;
      const templateBody =
        input.templateBody !== undefined
          ? input.templateBody.trim() || DEFAULT_OUTREACH_BODY
          : String(existing?.template_body ?? '') || DEFAULT_OUTREACH_BODY;
      const payload = {
        user_id: userId,
        smtp_host: smtpHost,
        smtp_port: smtpPort,
        smtp_secure: smtpSecure,
        smtp_user: smtpUser,
        encrypted_smtp_pass: encryptedSmtpPass,
        from_name: fromName,
        from_email: fromEmail,
        template_subject: templateSubject,
        template_body: templateBody,
        send_mode: normalizeEmailSendMode(input.sendMode ?? existing?.send_mode),
        daily_limit: Math.max(
          1,
          Math.min(200, input.dailyLimit ?? Number(existing?.daily_limit ?? 20)),
        ),
        min_delay_seconds: Math.max(
          0,
          Math.min(300, input.minDelaySeconds ?? Number(existing?.min_delay_seconds ?? 15)),
        ),
        use_llm_personalize:
          input.useLlmPersonalize !== undefined
            ? input.useLlmPersonalize
            : existing
              ? Boolean(existing.use_llm_personalize)
              : true,
        attach_resume:
          input.attachResume !== undefined
            ? input.attachResume
            : existing
              ? Boolean(existing.attach_resume)
              : true,
        automation_enabled:
          input.automationEnabled !== undefined
            ? input.automationEnabled
            : existing
              ? Boolean(existing.automation_enabled)
              : false,
        automation_timezone:
          input.automationTimezone !== undefined
            ? input.automationTimezone.trim() || DEFAULT_AUTOMATION_TIMEZONE
            : String(existing?.automation_timezone ?? '').trim() || DEFAULT_AUTOMATION_TIMEZONE,
        scan_start_hour: Math.max(
          0,
          Math.min(23, input.scanStartHour ?? (existing ? Number(existing.scan_start_hour ?? 4) : 4)),
        ),
        scan_end_hour: Math.max(
          0,
          Math.min(23, input.scanEndHour ?? (existing ? Number(existing.scan_end_hour ?? 7) : 7)),
        ),
        automation_platforms:
          input.automationPlatforms !== undefined
            ? normalizePlatformsArray(input.automationPlatforms)
            : normalizePlatformsArray(existing?.automation_platforms),
        automation_keywords:
          input.automationKeywords !== undefined
            ? normalizeStringArray(input.automationKeywords)
            : normalizeStringArray(existing?.automation_keywords),
        automation_max_scrolls: Math.max(
          0,
          Math.min(
            6,
            input.automationMaxScrolls ??
              (existing ? Number(existing.automation_max_scrolls ?? 3) : 3),
          ),
        ),
        last_scan_date:
          input.lastScanDate !== undefined
            ? input.lastScanDate
            : String(existing?.last_scan_date ?? ''),
        last_apply_date:
          input.lastApplyDate !== undefined
            ? input.lastApplyDate
            : String(existing?.last_apply_date ?? ''),
        automation_phase: normalizeAutomationPhase(
          input.automationPhase ?? existing?.automation_phase,
        ),
        automation_status_message:
          input.automationStatusMessage !== undefined
            ? input.automationStatusMessage
            : String(existing?.automation_status_message ?? ''),
        digest_email_enabled:
          input.digestEmailEnabled !== undefined
            ? input.digestEmailEnabled
            : Boolean(existing?.digest_email_enabled),
        digest_recipient_email:
          input.digestRecipientEmail !== undefined
            ? input.digestRecipientEmail.trim()
            : String(existing?.digest_recipient_email ?? ''),
        imap_sync_enabled:
          input.imapSyncEnabled !== undefined
            ? input.imapSyncEnabled
            : Boolean(existing?.imap_sync_enabled),
        imap_host:
          input.imapHost !== undefined
            ? input.imapHost.trim()
            : String(existing?.imap_host ?? ''),
        imap_port: Math.max(
          1,
          Math.min(65535, input.imapPort ?? (Number(existing?.imap_port ?? 993) || 993)),
        ),
        imap_secure:
          input.imapSecure !== undefined
            ? input.imapSecure
            : existing
              ? Boolean(existing.imap_secure)
              : true,
        last_imap_sync_at:
          input.lastImapSyncAt !== undefined
            ? input.lastImapSyncAt
            : existing?.last_imap_sync_at ?? null,
        min_match_score: Math.max(
          0,
          Math.min(100, input.minMatchScore ?? (Number(existing?.min_match_score ?? 0) || 0)),
        ),
        updated_at: now,
      };
      const { error } = await sb.from('email_outreach_settings').upsert(payload);
      if (error) throw new Error(error.message);
      return mapEmailOutreachSettingsView(payload as Record<string, unknown>);
    }

    return this.mutateLocalDb((db) => {
      const list = db.emailOutreachSettings ?? (db.emailOutreachSettings = []);
      let entry = list.find((s) => s.userId === userId);
      let encryptedSmtpPass = entry?.encryptedSmtpPass ?? '';
      if (input.clearPassword) {
        encryptedSmtpPass = '';
      } else if (typeof input.smtpPass === 'string' && input.smtpPass.trim()) {
        encryptedSmtpPass = encryptSecret(input.smtpPass.trim());
      }

      if (!entry) {
        const smtpUser = input.smtpUser?.trim() ?? fallbackEmail;
        entry = {
          userId,
          smtpHost: input.smtpHost?.trim() ?? '',
          smtpPort: input.smtpPort ?? 465,
          smtpSecure: input.smtpSecure ?? true,
          smtpUser,
          encryptedSmtpPass,
          fromName: input.fromName?.trim() ?? '',
          fromEmail: input.fromEmail?.trim() || smtpUser,
          templateSubject: input.templateSubject?.trim() || DEFAULT_OUTREACH_SUBJECT,
          templateBody: input.templateBody?.trim() || DEFAULT_OUTREACH_BODY,
          sendMode: normalizeEmailSendMode(input.sendMode),
          dailyLimit: Math.max(1, Math.min(200, input.dailyLimit ?? 20)),
          minDelaySeconds: Math.max(0, Math.min(300, input.minDelaySeconds ?? 15)),
          useLlmPersonalize: input.useLlmPersonalize ?? true,
          attachResume: input.attachResume ?? true,
          automationEnabled: input.automationEnabled ?? false,
          automationTimezone: input.automationTimezone?.trim() || DEFAULT_AUTOMATION_TIMEZONE,
          scanStartHour: Math.max(0, Math.min(23, input.scanStartHour ?? 4)),
          scanEndHour: Math.max(0, Math.min(23, input.scanEndHour ?? 7)),
          automationPlatforms: normalizePlatformsArray(input.automationPlatforms),
          automationKeywords: normalizeStringArray(input.automationKeywords),
          automationMaxScrolls: Math.max(0, Math.min(6, input.automationMaxScrolls ?? 3)),
          lastScanDate: input.lastScanDate ?? '',
          lastApplyDate: input.lastApplyDate ?? '',
          automationPhase: normalizeAutomationPhase(input.automationPhase),
          automationStatusMessage: input.automationStatusMessage ?? '',
          digestEmailEnabled: input.digestEmailEnabled ?? false,
          digestRecipientEmail: input.digestRecipientEmail?.trim() ?? '',
          imapSyncEnabled: input.imapSyncEnabled ?? false,
          imapHost: input.imapHost?.trim() ?? '',
          imapPort: Math.max(1, Math.min(65535, input.imapPort ?? 993)),
          imapSecure: input.imapSecure ?? true,
          lastImapSyncAt: input.lastImapSyncAt ?? null,
          minMatchScore: Math.max(0, Math.min(100, input.minMatchScore ?? 0)),
          updatedAt: now,
        };
        list.push(entry);
      } else {
        if (input.smtpHost !== undefined) entry.smtpHost = input.smtpHost.trim();
        if (input.smtpPort !== undefined) entry.smtpPort = input.smtpPort;
        if (input.smtpSecure !== undefined) entry.smtpSecure = input.smtpSecure;
        if (input.smtpUser !== undefined) entry.smtpUser = input.smtpUser.trim();
        entry.encryptedSmtpPass = encryptedSmtpPass;
        if (input.fromName !== undefined) entry.fromName = input.fromName.trim();
        if (input.fromEmail !== undefined) entry.fromEmail = input.fromEmail.trim();
        if (input.templateSubject !== undefined) {
          entry.templateSubject = input.templateSubject.trim() || DEFAULT_OUTREACH_SUBJECT;
        }
        if (input.templateBody !== undefined) {
          entry.templateBody = input.templateBody.trim() || DEFAULT_OUTREACH_BODY;
        }
        if (input.sendMode !== undefined) entry.sendMode = normalizeEmailSendMode(input.sendMode);
        if (input.dailyLimit !== undefined) {
          entry.dailyLimit = Math.max(1, Math.min(200, input.dailyLimit));
        }
        if (input.minDelaySeconds !== undefined) {
          entry.minDelaySeconds = Math.max(0, Math.min(300, input.minDelaySeconds));
        }
        if (input.useLlmPersonalize !== undefined) {
          entry.useLlmPersonalize = input.useLlmPersonalize;
        }
        if (input.attachResume !== undefined) entry.attachResume = input.attachResume;
        if (input.automationEnabled !== undefined) {
          entry.automationEnabled = input.automationEnabled;
        }
        if (input.automationTimezone !== undefined) {
          entry.automationTimezone = input.automationTimezone.trim() || DEFAULT_AUTOMATION_TIMEZONE;
        }
        if (input.scanStartHour !== undefined) {
          entry.scanStartHour = Math.max(0, Math.min(23, input.scanStartHour));
        }
        if (input.scanEndHour !== undefined) {
          entry.scanEndHour = Math.max(0, Math.min(23, input.scanEndHour));
        }
        if (input.automationPlatforms !== undefined) {
          entry.automationPlatforms = normalizePlatformsArray(input.automationPlatforms);
        }
        if (input.automationKeywords !== undefined) {
          entry.automationKeywords = normalizeStringArray(input.automationKeywords);
        }
        if (input.automationMaxScrolls !== undefined) {
          entry.automationMaxScrolls = Math.max(0, Math.min(6, input.automationMaxScrolls));
        }
        if (input.lastScanDate !== undefined) entry.lastScanDate = input.lastScanDate;
        if (input.lastApplyDate !== undefined) entry.lastApplyDate = input.lastApplyDate;
        if (input.automationPhase !== undefined) {
          entry.automationPhase = normalizeAutomationPhase(input.automationPhase);
        }
        if (input.automationStatusMessage !== undefined) {
          entry.automationStatusMessage = input.automationStatusMessage;
        }
        if (input.digestEmailEnabled !== undefined) {
          entry.digestEmailEnabled = input.digestEmailEnabled;
        }
        if (input.digestRecipientEmail !== undefined) {
          entry.digestRecipientEmail = input.digestRecipientEmail.trim();
        }
        if (input.imapSyncEnabled !== undefined) {
          entry.imapSyncEnabled = input.imapSyncEnabled;
        }
        if (input.imapHost !== undefined) {
          entry.imapHost = input.imapHost.trim();
        }
        if (input.imapPort !== undefined) {
          entry.imapPort = Math.max(1, Math.min(65535, input.imapPort));
        }
        if (input.imapSecure !== undefined) {
          entry.imapSecure = input.imapSecure;
        }
        if (input.lastImapSyncAt !== undefined) {
          entry.lastImapSyncAt = input.lastImapSyncAt;
        }
        if (input.minMatchScore !== undefined) {
          entry.minMatchScore = Math.max(0, Math.min(100, input.minMatchScore));
        }
        entry.updatedAt = now;
      }

      return this.mapLocalEmailOutreachSettingsView(entry, fallbackEmail);
    });
  }

  async listEmailOutreachItems(
    userId: string,
    status?: EmailOutreachStatus,
  ): Promise<EmailOutreachItem[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.listEmailOutreachItems(userId, status);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      let query = sb
        .from('email_outreach_items')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (status) query = query.eq('status', status);
      const { data } = await query;
      return (data ?? []).map((r) => mapEmailOutreachItemRow(r as Record<string, unknown>));
    }

    const db = await this.readLocalDb();
    return (db.emailOutreachItems ?? [])
      .filter((item) => item.userId === userId && (!status || item.status === status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getEmailOutreachItem(userId: string, id: string): Promise<EmailOutreachItem | null> {
    if (this.mode === 'postgres') {
      return this.postgres!.getEmailOutreachItem(userId, id);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data } = await sb
        .from('email_outreach_items')
        .select('*')
        .eq('user_id', userId)
        .eq('id', id)
        .maybeSingle();
      return data ? mapEmailOutreachItemRow(data as Record<string, unknown>) : null;
    }

    const db = await this.readLocalDb();
    return (db.emailOutreachItems ?? []).find((item) => item.userId === userId && item.id === id) ?? null;
  }

  async createEmailOutreachItems(
    userId: string,
    items: Array<{
      platform: PlatformName;
      sourceType: EmailOutreachSourceType;
      sourceUrl: string;
      sourceSnippet: string;
      recipientEmail: string;
      recipientName: string;
      company: string;
      role: string;
      location?: string;
      contactPhone?: string;
      subject: string;
      body: string;
      status?: EmailOutreachStatus;
      usedLlm: boolean;
      matchScore?: number;
      matchReasons?: string[];
    }>,
  ): Promise<{ added: EmailOutreachItem[]; skippedDuplicates: string[] }> {
    if (this.mode === 'postgres') {
      return this.postgres!.createEmailOutreachItems(userId, items);
    }
    const now = new Date().toISOString();

    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data: existingRows } = await sb
        .from('email_outreach_items')
        .select('recipient_email')
        .eq('user_id', userId);
      const seen = new Set(
        (existingRows ?? []).map((r) =>
          String((r as Record<string, unknown>).recipient_email ?? '').trim().toLowerCase(),
        ),
      );
      const added: EmailOutreachItem[] = [];
      const skippedDuplicates: string[] = [];

      for (const item of items) {
        const email = item.recipientEmail.trim().toLowerCase();
        if (!email) continue;
        if (seen.has(email)) {
          skippedDuplicates.push(email);
          continue;
        }
        seen.add(email);
        const { data, error } = await sb
          .from('email_outreach_items')
          .insert({
            id: crypto.randomUUID(),
            user_id: userId,
            platform: item.platform,
            source_type: item.sourceType,
            source_url: item.sourceUrl,
            source_snippet: item.sourceSnippet,
            recipient_email: email,
            recipient_name: item.recipientName,
            company: item.company,
            role: item.role,
            location: item.location ?? '',
            contact_phone: item.contactPhone ?? '',
            subject: item.subject,
            body: item.body,
            status: item.status ?? 'draft',
            used_llm: item.usedLlm,
            attached_resume_name: '',
            error_message: '',
            message_id: '',
            reply_status: 'none',
            reply_snippet: '',
            replied_at: null,
            match_score: Math.max(0, Math.min(100, Math.round(item.matchScore ?? 0))),
            match_reasons: normalizeStringArray(item.matchReasons),
            sent_at: null,
            created_at: now,
            updated_at: now,
          })
          .select('*')
          .single();
        if (error) {
          skippedDuplicates.push(email);
          continue;
        }
        added.push(mapEmailOutreachItemRow(data as Record<string, unknown>));
      }
      return { added, skippedDuplicates };
    }

    return this.mutateLocalDb((db) => {
      const list = db.emailOutreachItems ?? (db.emailOutreachItems = []);
      const seen = new Set(
        list
          .filter((item) => item.userId === userId)
          .map((item) => item.recipientEmail.trim().toLowerCase()),
      );
      const added: EmailOutreachItem[] = [];
      const skippedDuplicates: string[] = [];

      for (const item of items) {
        const email = item.recipientEmail.trim().toLowerCase();
        if (!email) continue;
        if (seen.has(email)) {
          skippedDuplicates.push(email);
          continue;
        }
        seen.add(email);
        const created: EmailOutreachItem = {
          id: crypto.randomUUID(),
          userId,
          platform: item.platform,
          sourceType: item.sourceType,
          sourceUrl: item.sourceUrl,
          sourceSnippet: item.sourceSnippet,
          recipientEmail: email,
          recipientName: item.recipientName,
          company: item.company,
          role: item.role,
          location: item.location ?? '',
          contactPhone: item.contactPhone ?? '',
          subject: item.subject,
          body: item.body,
          status: item.status ?? 'draft',
          usedLlm: item.usedLlm,
          attachedResumeName: '',
          errorMessage: '',
          messageId: '',
          replyStatus: 'none',
          replySnippet: '',
          repliedAt: null,
          matchScore: Math.max(0, Math.min(100, Math.round(item.matchScore ?? 0))),
          matchReasons: normalizeStringArray(item.matchReasons),
          sentAt: null,
          createdAt: now,
          updatedAt: now,
        };
        list.push(created);
        added.push(created);
      }

      return { added, skippedDuplicates };
    });
  }

  async updateEmailOutreachItem(
    userId: string,
    id: string,
    patch: Partial<
      Pick<
        EmailOutreachItem,
        | 'recipientName'
        | 'company'
        | 'role'
        | 'location'
        | 'contactPhone'
        | 'subject'
        | 'body'
        | 'status'
        | 'usedLlm'
        | 'attachedResumeName'
        | 'errorMessage'
        | 'messageId'
        | 'replyStatus'
        | 'replySnippet'
        | 'repliedAt'
        | 'matchScore'
        | 'matchReasons'
        | 'sentAt'
      >
    >,
  ): Promise<EmailOutreachItem | null> {
    if (this.mode === 'postgres') {
      return this.postgres!.updateEmailOutreachItem(userId, id, patch);
    }
    const now = new Date().toISOString();

    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const updates: Record<string, unknown> = { updated_at: now };
      if (patch.recipientName !== undefined) updates.recipient_name = patch.recipientName;
      if (patch.company !== undefined) updates.company = patch.company;
      if (patch.role !== undefined) updates.role = patch.role;
      if (patch.location !== undefined) updates.location = patch.location;
      if (patch.contactPhone !== undefined) updates.contact_phone = patch.contactPhone;
      if (patch.subject !== undefined) updates.subject = patch.subject;
      if (patch.body !== undefined) updates.body = patch.body;
      if (patch.status !== undefined) updates.status = patch.status;
      if (patch.usedLlm !== undefined) updates.used_llm = patch.usedLlm;
      if (patch.attachedResumeName !== undefined) {
        updates.attached_resume_name = patch.attachedResumeName;
      }
      if (patch.errorMessage !== undefined) updates.error_message = patch.errorMessage;
      if (patch.messageId !== undefined) updates.message_id = patch.messageId;
      if (patch.replyStatus !== undefined) updates.reply_status = normalizeReplyStatus(patch.replyStatus);
      if (patch.replySnippet !== undefined) updates.reply_snippet = patch.replySnippet;
      if (patch.repliedAt !== undefined) updates.replied_at = patch.repliedAt;
      if (patch.matchScore !== undefined) {
        updates.match_score = Math.max(0, Math.min(100, Math.round(patch.matchScore)));
      }
      if (patch.matchReasons !== undefined) {
        updates.match_reasons = normalizeStringArray(patch.matchReasons);
      }
      if (patch.sentAt !== undefined) updates.sent_at = patch.sentAt;
      const { data } = await sb
        .from('email_outreach_items')
        .update(updates)
        .eq('user_id', userId)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      return data ? mapEmailOutreachItemRow(data as Record<string, unknown>) : null;
    }

    return this.mutateLocalDb((db) => {
      const item = (db.emailOutreachItems ?? []).find((x) => x.userId === userId && x.id === id);
      if (!item) return null;
      if (patch.recipientName !== undefined) item.recipientName = patch.recipientName;
      if (patch.company !== undefined) item.company = patch.company;
      if (patch.role !== undefined) item.role = patch.role;
      if (patch.location !== undefined) item.location = patch.location;
      if (patch.contactPhone !== undefined) item.contactPhone = patch.contactPhone;
      if (patch.subject !== undefined) item.subject = patch.subject;
      if (patch.body !== undefined) item.body = patch.body;
      if (patch.status !== undefined) item.status = patch.status;
      if (patch.usedLlm !== undefined) item.usedLlm = patch.usedLlm;
      if (patch.attachedResumeName !== undefined) {
        item.attachedResumeName = patch.attachedResumeName;
      }
      if (patch.errorMessage !== undefined) item.errorMessage = patch.errorMessage;
      if (patch.messageId !== undefined) item.messageId = patch.messageId;
      if (patch.replyStatus !== undefined) item.replyStatus = normalizeReplyStatus(patch.replyStatus);
      if (patch.replySnippet !== undefined) item.replySnippet = patch.replySnippet;
      if (patch.repliedAt !== undefined) item.repliedAt = patch.repliedAt;
      if (patch.matchScore !== undefined) {
        item.matchScore = Math.max(0, Math.min(100, Math.round(patch.matchScore)));
      }
      if (patch.matchReasons !== undefined) {
        item.matchReasons = normalizeStringArray(patch.matchReasons);
      }
      if (patch.sentAt !== undefined) item.sentAt = patch.sentAt;
      item.updatedAt = now;
      return item;
    });
  }

  async deleteEmailOutreachItem(userId: string, id: string): Promise<boolean> {
    if (this.mode === 'postgres') {
      return this.postgres!.deleteEmailOutreachItem(userId, id);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { error, count } = await sb
        .from('email_outreach_items')
        .delete({ count: 'exact' })
        .eq('user_id', userId)
        .eq('id', id);
      if (error) throw new Error(error.message);
      return (count ?? 0) > 0;
    }

    return this.mutateLocalDb((db) => {
      const list = db.emailOutreachItems ?? [];
      const before = list.length;
      db.emailOutreachItems = list.filter((x) => !(x.userId === userId && x.id === id));
      return db.emailOutreachItems.length !== before;
    });
  }

  async countSentEmailOutreachSince(userId: string, sinceIso: string): Promise<number> {
    if (this.mode === 'postgres') {
      return this.postgres!.countSentEmailOutreachSince(userId, sinceIso);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { count } = await sb
        .from('email_outreach_items')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('status', 'sent')
        .gte('sent_at', sinceIso);
      return Number(count ?? 0);
    }

    const db = await this.readLocalDb();
    return (db.emailOutreachItems ?? []).filter(
      (item) =>
        item.userId === userId &&
        item.status === 'sent' &&
        Boolean(item.sentAt && item.sentAt >= sinceIso),
    ).length;
  }

  // ---- Phone-only Hiring Leads ----

  async listPhoneOutreachLeads(
    userId: string,
    status?: PhoneLeadStatus,
  ): Promise<PhoneOutreachLead[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.listPhoneOutreachLeads(userId, status);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      let query = sb
        .from('phone_outreach_leads')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (status) query = query.eq('status', status);
      const { data } = await query;
      return (data ?? []).map((r) => mapPhoneOutreachLeadRow(r as Record<string, unknown>));
    }

    const db = await this.readLocalDb();
    return (db.phoneOutreachLeads ?? [])
      .filter((lead) => lead.userId === userId && (!status || lead.status === status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createPhoneOutreachLeads(
    userId: string,
    leads: Array<{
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
      notes?: string;
    }>,
  ): Promise<{ added: PhoneOutreachLead[]; skippedDuplicates: string[] }> {
    if (this.mode === 'postgres') {
      return this.postgres!.createPhoneOutreachLeads(userId, leads);
    }
    const now = new Date().toISOString();

    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data: existingRows } = await sb
        .from('phone_outreach_leads')
        .select('normalized_phone')
        .eq('user_id', userId);
      const seen = new Set(
        (existingRows ?? []).map((r) =>
          String((r as Record<string, unknown>).normalized_phone ?? '').trim(),
        ),
      );
      const added: PhoneOutreachLead[] = [];
      const skippedDuplicates: string[] = [];

      for (const lead of leads) {
        const norm = lead.normalizedPhone.trim();
        if (!norm) continue;
        if (seen.has(norm)) {
          skippedDuplicates.push(norm);
          continue;
        }
        seen.add(norm);
        const { data, error } = await sb
          .from('phone_outreach_leads')
          .insert({
            id: crypto.randomUUID(),
            user_id: userId,
            platform: lead.platform,
            source_type: lead.sourceType,
            source_url: lead.sourceUrl,
            source_snippet: lead.sourceSnippet,
            phone_number: lead.phoneNumber,
            normalized_phone: norm,
            contact_name: lead.contactName,
            company: lead.company,
            role: lead.role,
            location: lead.location,
            status: 'new',
            notes: lead.notes ?? '',
            created_at: now,
            updated_at: now,
          })
          .select('*')
          .single();
        if (error) {
          skippedDuplicates.push(norm);
          continue;
        }
        added.push(mapPhoneOutreachLeadRow(data as Record<string, unknown>));
      }
      return { added, skippedDuplicates };
    }

    return this.mutateLocalDb((db) => {
      const list = db.phoneOutreachLeads ?? (db.phoneOutreachLeads = []);
      const seen = new Set(
        list.filter((l) => l.userId === userId).map((l) => l.normalizedPhone.trim()),
      );
      const added: PhoneOutreachLead[] = [];
      const skippedDuplicates: string[] = [];

      for (const lead of leads) {
        const norm = lead.normalizedPhone.trim();
        if (!norm) continue;
        if (seen.has(norm)) {
          skippedDuplicates.push(norm);
          continue;
        }
        seen.add(norm);
        const created: PhoneOutreachLead = {
          id: crypto.randomUUID(),
          userId,
          platform: lead.platform,
          sourceType: lead.sourceType,
          sourceUrl: lead.sourceUrl,
          sourceSnippet: lead.sourceSnippet,
          phoneNumber: lead.phoneNumber,
          normalizedPhone: norm,
          contactName: lead.contactName,
          company: lead.company,
          role: lead.role,
          location: lead.location,
          status: 'new',
          notes: lead.notes ?? '',
          createdAt: now,
          updatedAt: now,
        };
        list.push(created);
        added.push(created);
      }

      return { added, skippedDuplicates };
    });
  }

  async updatePhoneOutreachLead(
    userId: string,
    id: string,
    patch: Partial<
      Pick<PhoneOutreachLead, 'contactName' | 'company' | 'role' | 'location' | 'status' | 'notes'>
    >,
  ): Promise<PhoneOutreachLead | null> {
    if (this.mode === 'postgres') {
      return this.postgres!.updatePhoneOutreachLead(userId, id, patch);
    }
    const now = new Date().toISOString();

    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const updates: Record<string, unknown> = { updated_at: now };
      if (patch.contactName !== undefined) updates.contact_name = patch.contactName;
      if (patch.company !== undefined) updates.company = patch.company;
      if (patch.role !== undefined) updates.role = patch.role;
      if (patch.location !== undefined) updates.location = patch.location;
      if (patch.status !== undefined) updates.status = patch.status;
      if (patch.notes !== undefined) updates.notes = patch.notes;
      const { data } = await sb
        .from('phone_outreach_leads')
        .update(updates)
        .eq('user_id', userId)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      return data ? mapPhoneOutreachLeadRow(data as Record<string, unknown>) : null;
    }

    return this.mutateLocalDb((db) => {
      const lead = (db.phoneOutreachLeads ?? []).find((x) => x.userId === userId && x.id === id);
      if (!lead) return null;
      if (patch.contactName !== undefined) lead.contactName = patch.contactName;
      if (patch.company !== undefined) lead.company = patch.company;
      if (patch.role !== undefined) lead.role = patch.role;
      if (patch.location !== undefined) lead.location = patch.location;
      if (patch.status !== undefined) lead.status = patch.status;
      if (patch.notes !== undefined) lead.notes = patch.notes;
      lead.updatedAt = now;
      return lead;
    });
  }

  async deletePhoneOutreachLead(userId: string, id: string): Promise<boolean> {
    if (this.mode === 'postgres') {
      return this.postgres!.deletePhoneOutreachLead(userId, id);
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { error, count } = await sb
        .from('phone_outreach_leads')
        .delete({ count: 'exact' })
        .eq('user_id', userId)
        .eq('id', id);
      if (error) throw new Error(error.message);
      return (count ?? 0) > 0;
    }

    return this.mutateLocalDb((db) => {
      const list = db.phoneOutreachLeads ?? [];
      const before = list.length;
      db.phoneOutreachLeads = list.filter((x) => !(x.userId === userId && x.id === id));
      return db.phoneOutreachLeads.length !== before;
    });
  }

  // ---- Automation Run Reports & Enabled Users ----

  async listAutomationRunReports(userId: string, limit = 20): Promise<AutomationRunReport[]> {
    if (this.mode === 'postgres') {
      return this.postgres!.listAutomationRunReports(userId, limit);
    }
    const safeLimit = Math.max(1, Math.min(100, limit));
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data } = await sb
        .from('automation_run_reports')
        .select('*')
        .eq('user_id', userId)
        .order('started_at', { ascending: false })
        .limit(safeLimit);
      return (data ?? []).map((r) => mapAutomationRunReportRow(r as Record<string, unknown>));
    }

    const db = await this.readLocalDb();
    return (db.automationRunReports ?? [])
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, safeLimit);
  }

  async createAutomationRunReport(
    userId: string,
    report: {
      runDate: string;
      triggerType: AutomationTriggerType;
      phase: AutomationRunReport['phase'];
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
    },
  ): Promise<AutomationRunReport> {
    if (this.mode === 'postgres') {
      return this.postgres!.createAutomationRunReport(userId, report);
    }

    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data, error } = await sb
        .from('automation_run_reports')
        .insert({
          id: crypto.randomUUID(),
          user_id: userId,
          run_date: report.runDate,
          trigger_type: report.triggerType,
          phase: report.phase,
          started_at: report.startedAt,
          finished_at: report.finishedAt,
          scan_keywords: report.scanKeywords,
          platforms_scanned: report.platformsScanned,
          emails_found: report.emailsFound,
          drafts_added: report.draftsAdded,
          phone_leads_saved: report.phoneLeadsSaved,
          duplicates_skipped: report.duplicatesSkipped,
          applied_count: report.appliedCount,
          failed_count: report.failedCount,
          skipped_count: report.skippedCount,
          daily_cap_hit: report.dailyCapHit,
          applied_companies: report.appliedCompanies,
          not_applied_items: report.notAppliedItems,
          gate_notes: report.gateNotes,
          summary: report.summary,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return mapAutomationRunReportRow(data as Record<string, unknown>);
    }

    return this.mutateLocalDb((db) => {
      const list = db.automationRunReports ?? (db.automationRunReports = []);
      const created: AutomationRunReport = {
        id: crypto.randomUUID(),
        userId,
        ...report,
      };
      list.push(created);
      if (list.length > 250) {
        list.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
        list.length = 250;
      }
      return created;
    });
  }

  async listEnabledAutomationUsers(): Promise<Array<{ id: string; email: string }>> {
    if (this.mode === 'postgres') {
      return this.postgres!.listEnabledAutomationUsers();
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data } = await sb
        .from('email_outreach_settings')
        .select('user_id, from_email, smtp_user')
        .eq('automation_enabled', true);
      const users: Array<{ id: string; email: string }> = [];
      for (const row of data ?? []) {
        const userId = String((row as Record<string, unknown>).user_id ?? '');
        if (!userId) continue;
        let email = '';
        if (env.SUPABASE_SERVICE_ROLE_KEY) {
          const authRes = await sb.auth.admin.getUserById(userId).catch(() => null);
          email = authRes?.data?.user?.email ?? '';
        }
        if (!email) {
          const { data: prof } = await sb
            .from('profiles')
            .select('email')
            .eq('user_id', userId)
            .maybeSingle();
          email = String(prof?.email ?? '');
        }
        if (!email) {
          email = String(
            (row as Record<string, unknown>).from_email ??
              (row as Record<string, unknown>).smtp_user ??
              '',
          );
        }
        users.push({ id: userId, email });
      }
      return users;
    }

    const db = await this.readLocalDb();
    const userMap = new Map(db.users.map((u) => [u.id, u.email]));
    return (db.emailOutreachSettings ?? [])
      .filter((s) => Boolean(s.automationEnabled))
      .map((s) => ({
        id: s.userId,
        email: userMap.get(s.userId) ?? s.fromEmail ?? s.smtpUser ?? '',
      }))
      .filter((u) => Boolean(u.id));
  }

  // ---- Distributed Scheduler Lease Locks ----

  async acquireSchedulerLease(
    lockKey: string,
    ownerId: string,
    ttlSeconds = 900,
  ): Promise<boolean> {
    if (this.mode === 'postgres') {
      return this.postgres!.acquireSchedulerLease(lockKey, ownerId, ttlSeconds);
    }
    const nowMs = Date.now();
    const expiresAt = new Date(nowMs + Math.max(30, ttlSeconds) * 1000).toISOString();

    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      const { data: existing } = await sb
        .from('automation_scheduler_locks')
        .select('owner_id, expires_at')
        .eq('lock_key', lockKey)
        .maybeSingle();
      const existingExp = existing?.expires_at ? new Date(String(existing.expires_at)).getTime() : 0;
      if (existing && existing.owner_id !== ownerId && existingExp > nowMs) {
        return false;
      }
      const { error } = await sb.from('automation_scheduler_locks').upsert({
        lock_key: lockKey,
        owner_id: ownerId,
        expires_at: expiresAt,
        updated_at: new Date(nowMs).toISOString(),
      });
      return !error;
    }

    return this.mutateLocalDb((db) => {
      const locks = db.schedulerLocks ?? (db.schedulerLocks = []);
      const idx = locks.findIndex((l) => l.lockKey === lockKey);
      if (idx >= 0) {
        const existing = locks[idx]!;
        const existingExp = new Date(existing.expiresAt).getTime();
        if (existing.ownerId !== ownerId && existingExp > nowMs) {
          return false;
        }
        existing.ownerId = ownerId;
        existing.expiresAt = expiresAt;
        return true;
      }
      locks.push({ lockKey, ownerId, expiresAt });
      return true;
    });
  }

  async releaseSchedulerLease(lockKey: string, ownerId: string): Promise<void> {
    if (this.mode === 'postgres') {
      await this.postgres!.releaseSchedulerLease(lockKey, ownerId);
      return;
    }
    if (this.mode === 'supabase') {
      const sb = this.createServiceSupabase();
      await sb
        .from('automation_scheduler_locks')
        .delete()
        .eq('lock_key', lockKey)
        .eq('owner_id', ownerId);
      return;
    }
    await this.mutateLocalDb((db) => {
      const locks = db.schedulerLocks ?? [];
      db.schedulerLocks = locks.filter((l) => !(l.lockKey === lockKey && l.ownerId === ownerId));
    });
  }
}
