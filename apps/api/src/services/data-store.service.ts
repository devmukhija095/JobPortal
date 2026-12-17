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
  type CandidateProfile,
  type JobOpening,
  type JobStatus,
  type PlatformConnection,
  type PlatformName,
} from '../types.js';
import {
  decryptSecret,
  defaultProfile,
  encryptSecret,
  hashPassword,
  mapEventRow,
  mapJobRow,
  mapProfileRow,
  mapRunRow,
  mapTrainedAnswerRow,
  maskSecret,
  normalizeAgentProvider,
  normalizePlatform,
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

interface LocalDbSchema {
  users: LocalUserRecord[];
  profiles: CandidateProfile[];
  platformConnections: PlatformConnection[];
  jobs: JobOpening[];
  runs: ApplyRun[];
  events: ApplyEvent[];
  agentConfigs?: AgentUserConfigStored[];
  trainedAnswers?: AgentTrainedAnswer[];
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
}
