import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env, isSupabaseConfigured } from '../config/env.js';
import {
  PLATFORM_IDS,
  PlatformSchema,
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
  type RunStatus,
} from '../types.js';

function normalizePlatform(value: unknown): PlatformName {
  const parsed = PlatformSchema.safeParse(value);
  return parsed.success ? parsed.data : 'linkedin';
}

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

function deriveSecretKey(): Buffer {
  return crypto.createHash('sha256').update(env.LOCAL_AUTH_SECRET || 'rolebridge-secret').digest();
}

function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveSecretKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

function decryptSecret(token: string): string {
  if (!token) return '';
  const [ivB64, tagB64, encB64] = token.split('.');
  if (!ivB64 || !tagB64 || !encB64) return '';
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      deriveSecretKey(),
      Buffer.from(ivB64, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(encB64, 'base64url')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

function maskSecret(plain: string): string {
  if (!plain) return '';
  if (plain.length <= 8) return '••••••••';
  return `${plain.slice(0, 6)}•••${plain.slice(-4)}`;
}

function defaultProfile(userId: string, email: string): CandidateProfile {
  return {
    userId,
    fullName: '',
    email,
    phone: '',
    location: '',
    dateOfBirth: '',
    gender: '',
    nationality: '',
    languagesKnown: '',
    streetAddress: '',
    state: '',
    country: '',
    postalCode: '',
    headline: '',
    currentCompany: '',
    yearsExperience: 0,
    skills: [],
    currentCtc: '',
    expectedCtc: '',
    noticePeriod: '',
    highestDegree: '',
    fieldOfStudy: '',
    university: '',
    graduationYear: '',
    cgpaOrPercentage: '',
    workAuthorization: '',
    requiresSponsorship: false,
    willingToRelocate: true,
    workModePreference: '',
    disabilityStatus: '',
    veteranStatus: '',
    linkedinUrl: '',
    githubUrl: '',
    portfolioUrl: '',
    summary: '',
    achievements: [],
    preferredRoles: [],
    preferredLocations: [],
    resumePath: '',
    resumeFilename: '',
    resumeMime: '',
    resumeSize: 0,
    updatedAt: new Date().toISOString(),
  };
}

function mapProfileRow(row: Record<string, unknown>): CandidateProfile {
  return {
    userId: String(row.user_id ?? ''),
    fullName: String(row.full_name ?? ''),
    email: String(row.email ?? ''),
    phone: String(row.phone ?? ''),
    location: String(row.location ?? ''),
    dateOfBirth: String(row.date_of_birth ?? ''),
    gender: String(row.gender ?? ''),
    nationality: String(row.nationality ?? ''),
    languagesKnown: String(row.languages_known ?? ''),
    streetAddress: String(row.street_address ?? ''),
    state: String(row.state ?? ''),
    country: String(row.country ?? ''),
    postalCode: String(row.postal_code ?? ''),
    headline: String(row.headline ?? ''),
    currentCompany: String(row.current_company ?? ''),
    yearsExperience: Number(row.years_experience ?? 0),
    skills: Array.isArray(row.skills) ? row.skills.map(String) : [],
    currentCtc: String(row.current_ctc ?? ''),
    expectedCtc: String(row.expected_ctc ?? ''),
    noticePeriod: String(row.notice_period ?? ''),
    highestDegree: String(row.highest_degree ?? ''),
    fieldOfStudy: String(row.field_of_study ?? ''),
    university: String(row.university ?? ''),
    graduationYear: String(row.graduation_year ?? ''),
    cgpaOrPercentage: String(row.cgpa_or_percentage ?? ''),
    workAuthorization: String(row.work_authorization ?? ''),
    requiresSponsorship: Boolean(row.requires_sponsorship ?? false),
    willingToRelocate: row.willing_to_relocate === undefined ? true : Boolean(row.willing_to_relocate),
    workModePreference: String(row.work_mode_preference ?? ''),
    disabilityStatus: String(row.disability_status ?? ''),
    veteranStatus: String(row.veteran_status ?? ''),
    linkedinUrl: String(row.linkedin_url ?? ''),
    githubUrl: String(row.github_url ?? ''),
    portfolioUrl: String(row.portfolio_url ?? ''),
    summary: String(row.summary ?? ''),
    achievements: Array.isArray(row.achievements) ? row.achievements.map(String) : [],
    preferredRoles: Array.isArray(row.preferred_roles) ? row.preferred_roles.map(String) : [],
    preferredLocations: Array.isArray(row.preferred_locations)
      ? row.preferred_locations.map(String)
      : [],
    resumePath: String(row.resume_path ?? ''),
    resumeFilename: String(row.resume_filename ?? ''),
    resumeMime: String(row.resume_mime ?? ''),
    resumeSize: Number(row.resume_size ?? 0),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

function mapJobRow(row: Record<string, unknown>): JobOpening {
  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? ''),
    platform: normalizePlatform(row.platform),
    title: String(row.title ?? ''),
    company: String(row.company ?? ''),
    location: String(row.location ?? ''),
    salary: String(row.salary ?? ''),
    recruiterContact: String(row.recruiter_contact ?? ''),
    jobUrl: String(row.job_url ?? ''),
    externalId: String(row.external_id ?? ''),
    description: String(row.description ?? ''),
    status: String(row.status ?? 'queued') as JobStatus,
    notes: String(row.notes ?? ''),
    appliedAt: row.applied_at ? String(row.applied_at) : null,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

function mapRunRow(row: Record<string, unknown>): ApplyRun {
  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? ''),
    platform: normalizePlatform(row.platform),
    status: String(row.status ?? 'idle') as RunStatus,
    totalJobs: Number(row.total_jobs ?? 0),
    completedJobs: Number(row.completed_jobs ?? 0),
    appliedCount: Number(row.applied_count ?? 0),
    captchaPausedCount: Number(row.captcha_paused_count ?? 0),
    currentJobId: row.current_job_id ? String(row.current_job_id) : null,
    startedAt: String(row.started_at ?? new Date().toISOString()),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  };
}

function mapEventRow(row: Record<string, unknown>): ApplyEvent {
  return {
    id: String(row.id ?? ''),
    runId: String(row.run_id ?? ''),
    jobId: row.job_id ? String(row.job_id) : null,
    userId: String(row.user_id ?? ''),
    level: (row.level as ApplyEvent['level']) ?? 'info',
    eventType: String(row.event_type ?? ''),
    message: String(row.message ?? ''),
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const target = Buffer.from(hash, 'hex');
  return derived.length === target.length && crypto.timingSafeEqual(derived, target);
}

function signLocalToken(userId: string, email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', env.LOCAL_AUTH_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyLocalToken(token: string): { id: string; email: string } | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto
    .createHmac('sha256', env.LOCAL_AUTH_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      email?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.email || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return { id: parsed.sub, email: parsed.email };
  } catch {
    return null;
  }
}

export class DataStoreService {
  readonly dataDir: string;
  private writeLock: Promise<void> = Promise.resolve();

  constructor(options: { dataDir?: string } = {}) {
    this.dataDir = options.dataDir ?? env.LOCAL_DATA_DIR;
  }

  get mode(): 'supabase' | 'local' {
    return isSupabaseConfigured() ? 'supabase' : 'local';
  }

  private get storePath(): string {
    return path.join(this.dataDir, 'store.json');
  }

  getSessionFilePath(userId: string, platform: PlatformName): string {
    return path.join(this.dataDir, 'sessions', userId, `${platform}.json`);
  }

  getSessionProfileDir(userId: string, platform: PlatformName): string {
    return path.join(this.dataDir, 'sessions', userId, `${platform}-profile`);
  }

  private getLocalResumeDir(userId: string): string {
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
        accessToken: signLocalToken(userRecord.id, userRecord.email),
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

    const db = await this.readLocalDb();
    const found = db.users.find((u) => u.email === cleanEmail);
    if (!found || !verifyPassword(password, found.passwordHash)) {
      throw new Error('Invalid email or password');
    }
    return {
      id: found.id,
      email: found.email,
      accessToken: signLocalToken(found.id, found.email),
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

    const verified = verifyLocalToken(token);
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

    const db = await this.readLocalDb();
    const existing = db.profiles.find((p) => p.userId === user.id);
    const defaults = defaultProfile(user.id, user.email);
    return existing ? { ...defaults, ...existing } : defaults;
  }

  async upsertProfile(
    user: AuthUser,
    patch: Partial<Omit<CandidateProfile, 'userId' | 'updatedAt'>>,
  ): Promise<CandidateProfile> {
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
    const localDir = this.getLocalResumeDir(user.id);
    await fs.mkdir(localDir, { recursive: true });
    const localFilePath = path.join(localDir, safeName);
    await fs.writeFile(localFilePath, file.buffer);

    let storedPath = localFilePath;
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
      storedPath = objectKey;
    }

    return this.upsertProfile(user, {
      resumePath: storedPath,
      resumeFilename: safeName,
      resumeMime: file.mimeType,
      resumeSize: file.buffer.length,
    });
  }

  async getLocalResumeForPlaywright(user: AuthUser): Promise<string | null> {
    const profile = await this.getProfile(user);
    if (!profile.resumeFilename) return null;

    const localCandidate = path.join(this.getLocalResumeDir(user.id), profile.resumeFilename);
    try {
      await fs.access(localCandidate);
      return localCandidate;
    } catch {
      if (this.mode === 'supabase' && profile.resumePath) {
        const sb = this.createUserSupabase(user.accessToken);
        const { data, error } = await sb.storage
          .from(env.SUPABASE_RESUME_BUCKET)
          .download(profile.resumePath);
        if (!error && data) {
          const buf = Buffer.from(await data.arrayBuffer());
          await fs.mkdir(this.getLocalResumeDir(user.id), { recursive: true });
          await fs.writeFile(localCandidate, buf);
          return localCandidate;
        }
      }
      return null;
    }
  }

  async readResumeBuffer(
    user: AuthUser,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
    const profile = await this.getProfile(user);
    if (!profile.resumeFilename) return null;
    const localPath = await this.getLocalResumeForPlaywright(user);
    if (!localPath) return null;
    const buffer = await fs.readFile(localPath);
    return {
      buffer,
      filename: profile.resumeFilename,
      mimeType: profile.resumeMime || 'application/octet-stream',
    };
  }

  // ---- Platform Connections ----

  private async hasSavedSessionFile(userId: string, platform: PlatformName): Promise<boolean> {
    try {
      await fs.access(this.getSessionFilePath(userId, platform));
      return true;
    } catch {
      return false;
    }
  }

  async getPlatforms(user: AuthUser): Promise<PlatformConnection[]> {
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
    const now = new Date().toISOString();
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
    const now = new Date().toISOString();
    const pattern = input.questionPattern.replace(/\s+/g, ' ').trim();
    const answer = input.answer.trim();
    const normPattern = pattern.toLowerCase();
    const scope = input.platformScope ?? 'global';
    const initialConfidence = input.category === 'learned' ? 0.55 : 0.75;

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
    await this.mutateLocalDb((db) => {
      const rule = (db.trainedAnswers ?? []).find((r) => r.userId === userId && r.id === ruleId);
      if (rule) {
        rule.hitCount = (rule.hitCount ?? 0) + 1;
        rule.confidence = Math.min(0.95, Number(((rule.confidence ?? 0.65) + 0.05).toFixed(2)));
      }
    }).catch(() => undefined);
  }

  async deleteTrainedAnswer(userId: string, id: string): Promise<boolean> {
    return this.mutateLocalDb((db) => {
      const list = db.trainedAnswers ?? [];
      const before = list.length;
      db.trainedAnswers = list.filter((r) => !(r.userId === userId && r.id === id));
      return db.trainedAnswers.length !== before;
    });
  }
}
