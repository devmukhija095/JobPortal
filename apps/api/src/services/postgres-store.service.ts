import crypto from 'node:crypto';
import pg, { type PoolConfig, type QueryResultRow } from 'pg';
import {
  PLATFORM_IDS,
  type AgentConfigView,
  type AgentProviderId,
  type AgentTrainedAnswer,
  type ApplyEvent,
  type ApplyRun,
  type AuthUser,
  type AutomationPhase,
  type AutomationRunReport,
  type AutomationTriggerType,
  type CallRecallSnapshot,
  type CandidateProfile,
  type CandidateProject,
  type DecryptedEmailOutreachSettings,
  type EmailOutreachItem,
  type EmailOutreachSettingsView,
  type EmailOutreachSourceType,
  type EmailOutreachStatus,
  type EmailSendMode,
  type JobOpening,
  type JobStatus,
  type LinkedInConnection,
  type PhoneLeadStatus,
  type PhoneOutreachLead,
  type PlatformConnection,
  type PlatformName,
  type ReportAppliedCompany,
  type ReportNotAppliedItem,
  type ResumeVariant,
} from '../types.js';
import {
  DEFAULT_AUTOMATION_TIMEZONE,
  DEFAULT_FOLLOW_UP_TEMPLATE,
  DEFAULT_OUTREACH_BODY,
  DEFAULT_OUTREACH_SUBJECT,
  agentKeyFor,
  decryptSecret,
  defaultEmailOutreachSettingsView,
  defaultProfile,
  encryptSecret,
  hashPassword,
  mapAutomationRunReportRow,
  mapCallRecallSnapshotRow,
  mapCandidateProjectRow,
  mapEmailOutreachItemRow,
  mapEmailOutreachSettingsView,
  mapEventRow,
  mapJobRow,
  mapLinkedInConnectionRow,
  mapPhoneOutreachLeadRow,
  mapProfileRow,
  mapResumeVariantRow,
  mapRunRow,
  mapTrainedAnswerRow,
  maskSecret,
  normalizeAgentProvider,
  normalizeAutomationPhase,
  normalizeEmailSendMode,
  normalizePlatform,
  normalizePlatformsArray,
  normalizeReplyCategory,
  normalizeReplyStatus,
  normalizeStringArray,
  signAuthToken,
  toIsoString,
  verifyAuthToken,
  verifyPassword,
  type PortalStorageState,
} from './data-store.helpers.js';

const { Pool } = pg;

export interface PgPoolLike {
  query<R extends QueryResultRow = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
  end(): Promise<void>;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS public.app_users (
    id uuid PRIMARY KEY,
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS public.profiles (
    user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
    full_name text NOT NULL DEFAULT '',
    email text NOT NULL DEFAULT '',
    phone text NOT NULL DEFAULT '',
    location text NOT NULL DEFAULT '',
    date_of_birth text NOT NULL DEFAULT '',
    gender text NOT NULL DEFAULT '',
    nationality text NOT NULL DEFAULT '',
    languages_known text NOT NULL DEFAULT '',
    street_address text NOT NULL DEFAULT '',
    state text NOT NULL DEFAULT '',
    country text NOT NULL DEFAULT '',
    postal_code text NOT NULL DEFAULT '',
    headline text NOT NULL DEFAULT '',
    current_company text NOT NULL DEFAULT '',
    years_experience double precision NOT NULL DEFAULT 0,
    skills text[] NOT NULL DEFAULT '{}',
    current_ctc text NOT NULL DEFAULT '',
    expected_ctc text NOT NULL DEFAULT '',
    notice_period text NOT NULL DEFAULT '',
    highest_degree text NOT NULL DEFAULT '',
    field_of_study text NOT NULL DEFAULT '',
    university text NOT NULL DEFAULT '',
    graduation_year text NOT NULL DEFAULT '',
    cgpa_or_percentage text NOT NULL DEFAULT '',
    work_authorization text NOT NULL DEFAULT '',
    requires_sponsorship boolean NOT NULL DEFAULT false,
    willing_to_relocate boolean NOT NULL DEFAULT true,
    work_mode_preference text NOT NULL DEFAULT '',
    disability_status text NOT NULL DEFAULT '',
    veteran_status text NOT NULL DEFAULT '',
    linkedin_url text NOT NULL DEFAULT '',
    github_url text NOT NULL DEFAULT '',
    portfolio_url text NOT NULL DEFAULT '',
    summary text NOT NULL DEFAULT '',
    achievements text[] NOT NULL DEFAULT '{}',
    preferred_roles text[] NOT NULL DEFAULT '{}',
    preferred_locations text[] NOT NULL DEFAULT '{}',
    resume_path text NOT NULL DEFAULT '',
    resume_filename text NOT NULL DEFAULT '',
    resume_mime text NOT NULL DEFAULT '',
    resume_size integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS public.resume_files (
    user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
    filename text NOT NULL,
    mime_type text NOT NULL,
    size_bytes integer NOT NULL,
    file_data bytea NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS public.platform_connections (
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    platform text NOT NULL,
    is_selected boolean NOT NULL DEFAULT false,
    session_saved boolean NOT NULL DEFAULT false,
    last_used_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, platform)
  )`,
  `CREATE TABLE IF NOT EXISTS public.portal_sessions (
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    platform text NOT NULL,
    storage_state jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, platform)
  )`,
  `CREATE TABLE IF NOT EXISTS public.job_openings (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    platform text NOT NULL,
    title text NOT NULL,
    company text NOT NULL DEFAULT '',
    location text NOT NULL DEFAULT '',
    salary text NOT NULL DEFAULT '',
    recruiter_contact text NOT NULL DEFAULT '',
    job_url text NOT NULL,
    external_id text NOT NULL DEFAULT '',
    description text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'queued',
    notes text NOT NULL DEFAULT '',
    applied_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, platform, job_url)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_job_openings_user_platform
    ON public.job_openings (user_id, platform, status)`,
  `CREATE TABLE IF NOT EXISTS public.apply_runs (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    platform text NOT NULL,
    status text NOT NULL DEFAULT 'idle',
    total_jobs integer NOT NULL DEFAULT 0,
    completed_jobs integer NOT NULL DEFAULT 0,
    applied_count integer NOT NULL DEFAULT 0,
    captcha_paused_count integer NOT NULL DEFAULT 0,
    current_job_id uuid,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
  )`,
  `CREATE TABLE IF NOT EXISTS public.apply_events (
    id uuid PRIMARY KEY,
    run_id uuid NOT NULL REFERENCES public.apply_runs(id) ON DELETE CASCADE,
    job_id uuid,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    level text NOT NULL DEFAULT 'info',
    event_type text NOT NULL,
    message text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS public.agent_configs (
    user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
    provider text NOT NULL DEFAULT 'builtin',
    model text NOT NULL DEFAULT '',
    base_url text NOT NULL DEFAULT '',
    encrypted_api_key text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS public.trained_answers (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    question_pattern text NOT NULL,
    answer text NOT NULL,
    category text NOT NULL DEFAULT 'custom',
    match_mode text NOT NULL DEFAULT 'contains',
    platform_scope text NOT NULL DEFAULT 'global',
    confidence double precision NOT NULL DEFAULT 0.7,
    hit_count integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, question_pattern, platform_scope)
  )`,
  `CREATE TABLE IF NOT EXISTS public.email_outreach_settings (
    user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
    smtp_host text NOT NULL DEFAULT '',
    smtp_port integer NOT NULL DEFAULT 465,
    smtp_secure boolean NOT NULL DEFAULT true,
    smtp_user text NOT NULL DEFAULT '',
    encrypted_smtp_pass text NOT NULL DEFAULT '',
    from_name text NOT NULL DEFAULT '',
    from_email text NOT NULL DEFAULT '',
    template_subject text NOT NULL DEFAULT '',
    template_body text NOT NULL DEFAULT '',
    send_mode text NOT NULL DEFAULT 'review',
    daily_limit integer NOT NULL DEFAULT 20,
    min_delay_seconds integer NOT NULL DEFAULT 15,
    use_llm_personalize boolean NOT NULL DEFAULT true,
    attach_resume boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS public.email_outreach_items (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    platform text NOT NULL DEFAULT 'linkedin',
    source_type text NOT NULL DEFAULT 'paste',
    source_url text NOT NULL DEFAULT '',
    source_snippet text NOT NULL DEFAULT '',
    recipient_email text NOT NULL,
    recipient_name text NOT NULL DEFAULT '',
    company text NOT NULL DEFAULT '',
    role text NOT NULL DEFAULT '',
    subject text NOT NULL DEFAULT '',
    body text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'draft',
    used_llm boolean NOT NULL DEFAULT false,
    attached_resume_name text NOT NULL DEFAULT '',
    error_message text NOT NULL DEFAULT '',
    sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS email_outreach_items_user_email_idx
   ON public.email_outreach_items (user_id, lower(recipient_email))`,
  `ALTER TABLE public.email_outreach_settings
     ADD COLUMN IF NOT EXISTS automation_enabled boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS automation_timezone text NOT NULL DEFAULT 'Asia/Kolkata',
     ADD COLUMN IF NOT EXISTS scan_start_hour integer NOT NULL DEFAULT 4,
     ADD COLUMN IF NOT EXISTS scan_start_minute integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS scan_end_hour integer NOT NULL DEFAULT 7,
     ADD COLUMN IF NOT EXISTS scan_end_minute integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS automation_platforms text[] NOT NULL DEFAULT '{linkedin}',
     ADD COLUMN IF NOT EXISTS automation_keywords text[] NOT NULL DEFAULT '{}',
     ADD COLUMN IF NOT EXISTS automation_max_scrolls integer NOT NULL DEFAULT 3,
     ADD COLUMN IF NOT EXISTS last_scan_date text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS last_apply_date text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS automation_phase text NOT NULL DEFAULT 'idle',
     ADD COLUMN IF NOT EXISTS automation_status_message text NOT NULL DEFAULT ''`,
  `ALTER TABLE public.email_outreach_items
     ADD COLUMN IF NOT EXISTS location text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS contact_phone text NOT NULL DEFAULT ''`,
  `CREATE TABLE IF NOT EXISTS public.phone_outreach_leads (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    platform text NOT NULL DEFAULT 'linkedin',
    source_type text NOT NULL DEFAULT 'paste',
    source_url text NOT NULL DEFAULT '',
    source_snippet text NOT NULL DEFAULT '',
    phone_number text NOT NULL,
    normalized_phone text NOT NULL,
    contact_name text NOT NULL DEFAULT '',
    company text NOT NULL DEFAULT '',
    role text NOT NULL DEFAULT '',
    location text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'new',
    notes text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS phone_outreach_leads_user_phone_idx
   ON public.phone_outreach_leads (user_id, normalized_phone)`,
  `CREATE TABLE IF NOT EXISTS public.automation_run_reports (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    run_date text NOT NULL,
    trigger_type text NOT NULL DEFAULT 'scheduled',
    phase text NOT NULL DEFAULT 'completed',
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    scan_keywords text[] NOT NULL DEFAULT '{}',
    platforms_scanned text[] NOT NULL DEFAULT '{}',
    emails_found integer NOT NULL DEFAULT 0,
    drafts_added integer NOT NULL DEFAULT 0,
    phone_leads_saved integer NOT NULL DEFAULT 0,
    duplicates_skipped integer NOT NULL DEFAULT 0,
    applied_count integer NOT NULL DEFAULT 0,
    failed_count integer NOT NULL DEFAULT 0,
    skipped_count integer NOT NULL DEFAULT 0,
    daily_cap_hit boolean NOT NULL DEFAULT false,
    applied_companies jsonb NOT NULL DEFAULT '[]'::jsonb,
    not_applied_items jsonb NOT NULL DEFAULT '[]'::jsonb,
    gate_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
    summary text NOT NULL DEFAULT ''
  )`,
  `ALTER TABLE public.email_outreach_settings
     ADD COLUMN IF NOT EXISTS digest_email_enabled boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS digest_recipient_email text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS imap_sync_enabled boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS imap_host text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS imap_port integer NOT NULL DEFAULT 993,
     ADD COLUMN IF NOT EXISTS imap_secure boolean NOT NULL DEFAULT true,
     ADD COLUMN IF NOT EXISTS last_imap_sync_at timestamptz,
     ADD COLUMN IF NOT EXISTS min_match_score integer NOT NULL DEFAULT 0`,
  `ALTER TABLE public.email_outreach_items
     ADD COLUMN IF NOT EXISTS message_id text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS reply_status text NOT NULL DEFAULT 'none',
     ADD COLUMN IF NOT EXISTS reply_snippet text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS replied_at timestamptz,
     ADD COLUMN IF NOT EXISTS match_score integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS match_reasons text[] NOT NULL DEFAULT '{}'`,
  `CREATE INDEX IF NOT EXISTS email_outreach_items_user_reply_idx
   ON public.email_outreach_items (user_id, reply_status)`,
  `CREATE TABLE IF NOT EXISTS public.automation_scheduler_locks (
    lock_key text PRIMARY KEY,
    owner_id text NOT NULL,
    expires_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE public.email_outreach_settings
     ADD COLUMN IF NOT EXISTS follow_up_enabled boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS follow_up_days integer NOT NULL DEFAULT 4,
     ADD COLUMN IF NOT EXISTS max_follow_ups integer NOT NULL DEFAULT 1,
     ADD COLUMN IF NOT EXISTS follow_up_template text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS warmup_enabled boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS warmup_start_cap integer NOT NULL DEFAULT 5,
     ADD COLUMN IF NOT EXISTS warmup_step_per_day integer NOT NULL DEFAULT 3,
     ADD COLUMN IF NOT EXISTS send_window_enabled boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS send_window_start_hour integer NOT NULL DEFAULT 9,
     ADD COLUMN IF NOT EXISTS send_window_start_minute integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS send_window_end_hour integer NOT NULL DEFAULT 12,
     ADD COLUMN IF NOT EXISTS send_window_end_minute integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS preflight_mx_enabled boolean NOT NULL DEFAULT true,
     ADD COLUMN IF NOT EXISTS auto_attach_cover_letter boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS auto_pick_resume boolean NOT NULL DEFAULT true,
     ADD COLUMN IF NOT EXISTS min_expected_inr_lpa integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS min_expected_usd_annual integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS max_job_age_days integer NOT NULL DEFAULT 30,
     ADD COLUMN IF NOT EXISTS ats_board_targets text[] NOT NULL DEFAULT '{}',
     ADD COLUMN IF NOT EXISTS public_feeds_enabled text[] NOT NULL DEFAULT '{}',
     ADD COLUMN IF NOT EXISTS job_alert_imap_enabled boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS encrypted_telegram_bot_token text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS telegram_chat_id text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS alert_webhook_url text NOT NULL DEFAULT ''`,
  `ALTER TABLE public.email_outreach_items
     ADD COLUMN IF NOT EXISTS reply_category text NOT NULL DEFAULT 'none',
     ADD COLUMN IF NOT EXISTS suggested_reply text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS meeting_url text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS interview_at timestamptz,
     ADD COLUMN IF NOT EXISTS interview_source text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS follow_up_count integer NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS last_follow_up_at timestamptz,
     ADD COLUMN IF NOT EXISTS resume_variant_id text NOT NULL DEFAULT '',
     ADD COLUMN IF NOT EXISTS cover_letter_attached boolean NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS public.resume_variants (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    label text NOT NULL,
    target_role text NOT NULL DEFAULT '',
    skills text[] NOT NULL DEFAULT '{}',
    filename text NOT NULL,
    mime_type text NOT NULL DEFAULT 'application/octet-stream',
    size_bytes integer NOT NULL DEFAULT 0,
    file_data bytea,
    is_default boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS public.candidate_projects (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    name text NOT NULL,
    url text NOT NULL,
    description text NOT NULL DEFAULT '',
    tags text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS public.linkedin_connections (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    full_name text NOT NULL,
    company text NOT NULL,
    company_normalized text NOT NULL,
    position text NOT NULL DEFAULT '',
    email text NOT NULL DEFAULT '',
    profile_url text NOT NULL DEFAULT '',
    connected_on text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS linkedin_connections_user_comp_idx
   ON public.linkedin_connections (user_id, company_normalized)`,
  `CREATE TABLE IF NOT EXISTS public.call_recall_snapshots (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
    outreach_item_id text NOT NULL DEFAULT '',
    company text NOT NULL DEFAULT '',
    role text NOT NULL DEFAULT '',
    location text NOT NULL DEFAULT '',
    salary_text text NOT NULL DEFAULT '',
    recruiter_email text NOT NULL DEFAULT '',
    contact_phone text NOT NULL DEFAULT '',
    source_url text NOT NULL DEFAULT '',
    resume_used text NOT NULL DEFAULT '',
    email_subject text NOT NULL DEFAULT '',
    email_body text NOT NULL DEFAULT '',
    jd_snapshot text NOT NULL DEFAULT '',
    applied_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS call_recall_user_applied_idx
   ON public.call_recall_snapshots (user_id, applied_at DESC)`,
];

function resolvePoolConfig(databaseUrl: string): PoolConfig {
  const parsed = new URL(databaseUrl);
  const host = parsed.hostname.toLowerCase();
  const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase() ?? '';
  const isInternal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.railway.internal') ||
    host.endsWith('.internal');
  const useSsl =
    sslMode === 'require' ||
    sslMode === 'verify-ca' ||
    sslMode === 'verify-full' ||
    (!isInternal && sslMode !== 'disable');

  return {
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

/** Direct PostgreSQL persistence backend storing accounts, profiles, resumes, sessions, jobs, runs, and instincts. */
export class PostgresStoreService {
  private readonly pool: PgPoolLike;
  private readyPromise: Promise<void> | null = null;

  constructor(options: { databaseUrl: string; pool?: PgPoolLike }) {
    this.pool = options.pool ?? new Pool(resolvePoolConfig(options.databaseUrl));
  }

  async ensureReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = (async () => {
        for (const stmt of SCHEMA_STATEMENTS) {
          await this.pool.query(stmt);
        }
      })().catch((err) => {
        this.readyPromise = null;
        throw err;
      });
    }
    await this.readyPromise;
  }

  async close(): Promise<void> {
    await this.pool.end().catch(() => undefined);
  }

  async signUp(
    email: string,
    password: string,
  ): Promise<{ user: AuthUser; needsEmailConfirmation: boolean }> {
    await this.ensureReady();
    const cleanEmail = email.trim().toLowerCase();
    const existing = await this.pool.query<{ id: string }>(
      'SELECT id FROM public.app_users WHERE email = $1 LIMIT 1',
      [cleanEmail],
    );
    if (existing.rows.length > 0) {
      throw new Error('An account with this email already exists');
    }

    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.pool.query(
      'INSERT INTO public.app_users (id, email, password_hash, created_at) VALUES ($1, $2, $3, $4)',
      [userId, cleanEmail, hashPassword(password), now],
    );
    await this.pool.query(
      'INSERT INTO public.profiles (user_id, email, created_at, updated_at) VALUES ($1, $2, $3, $3) ON CONFLICT (user_id) DO NOTHING',
      [userId, cleanEmail, now],
    );

    return {
      user: {
        id: userId,
        email: cleanEmail,
        accessToken: signAuthToken(userId, cleanEmail),
      },
      needsEmailConfirmation: false,
    };
  }

  async login(email: string, password: string): Promise<AuthUser> {
    await this.ensureReady();
    const cleanEmail = email.trim().toLowerCase();
    const res = await this.pool.query<{ id: string; email: string; password_hash: string }>(
      'SELECT id, email, password_hash FROM public.app_users WHERE email = $1 LIMIT 1',
      [cleanEmail],
    );
    const found = res.rows[0];
    if (!found || !verifyPassword(password, found.password_hash)) {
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
    const verified = verifyAuthToken(token);
    if (!verified) return null;
    await this.ensureReady();
    const res = await this.pool.query<{ id: string; email: string }>(
      'SELECT id, email FROM public.app_users WHERE id = $1 LIMIT 1',
      [verified.id],
    );
    const row = res.rows[0];
    if (!row) return null;
    return { id: row.id, email: row.email, accessToken: token };
  }

  async getProfile(user: AuthUser): Promise<CandidateProfile> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.profiles WHERE user_id = $1 LIMIT 1',
      [user.id],
    );
    if (res.rows[0]) {
      return mapProfileRow(res.rows[0]);
    }
    const fresh = defaultProfile(user.id, user.email);
    await this.pool.query(
      'INSERT INTO public.profiles (user_id, email, updated_at) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING',
      [fresh.userId, fresh.email, fresh.updatedAt],
    );
    return fresh;
  }

  async upsertProfile(
    user: AuthUser,
    patch: Partial<Omit<CandidateProfile, 'userId' | 'updatedAt'>>,
  ): Promise<CandidateProfile> {
    await this.ensureReady();
    const current = await this.getProfile(user);
    const merged: CandidateProfile = {
      ...current,
      ...patch,
      userId: user.id,
      updatedAt: new Date().toISOString(),
    };

    const res = await this.pool.query(
      `INSERT INTO public.profiles (
        user_id, full_name, email, phone, location, date_of_birth, gender, nationality,
        languages_known, street_address, state, country, postal_code, headline, current_company,
        years_experience, skills, current_ctc, expected_ctc, notice_period, highest_degree,
        field_of_study, university, graduation_year, cgpa_or_percentage, work_authorization,
        requires_sponsorship, willing_to_relocate, work_mode_preference, disability_status,
        veteran_status, linkedin_url, github_url, portfolio_url, summary, achievements,
        preferred_roles, preferred_locations, resume_path, resume_filename, resume_mime,
        resume_size, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, $19, $20, $21,
        $22, $23, $24, $25, $26,
        $27, $28, $29, $30,
        $31, $32, $33, $34, $35, $36,
        $37, $38, $39, $40, $41,
        $42, $43
      )
      ON CONFLICT (user_id) DO UPDATE SET
        full_name = EXCLUDED.full_name,
        email = EXCLUDED.email,
        phone = EXCLUDED.phone,
        location = EXCLUDED.location,
        date_of_birth = EXCLUDED.date_of_birth,
        gender = EXCLUDED.gender,
        nationality = EXCLUDED.nationality,
        languages_known = EXCLUDED.languages_known,
        street_address = EXCLUDED.street_address,
        state = EXCLUDED.state,
        country = EXCLUDED.country,
        postal_code = EXCLUDED.postal_code,
        headline = EXCLUDED.headline,
        current_company = EXCLUDED.current_company,
        years_experience = EXCLUDED.years_experience,
        skills = EXCLUDED.skills,
        current_ctc = EXCLUDED.current_ctc,
        expected_ctc = EXCLUDED.expected_ctc,
        notice_period = EXCLUDED.notice_period,
        highest_degree = EXCLUDED.highest_degree,
        field_of_study = EXCLUDED.field_of_study,
        university = EXCLUDED.university,
        graduation_year = EXCLUDED.graduation_year,
        cgpa_or_percentage = EXCLUDED.cgpa_or_percentage,
        work_authorization = EXCLUDED.work_authorization,
        requires_sponsorship = EXCLUDED.requires_sponsorship,
        willing_to_relocate = EXCLUDED.willing_to_relocate,
        work_mode_preference = EXCLUDED.work_mode_preference,
        disability_status = EXCLUDED.disability_status,
        veteran_status = EXCLUDED.veteran_status,
        linkedin_url = EXCLUDED.linkedin_url,
        github_url = EXCLUDED.github_url,
        portfolio_url = EXCLUDED.portfolio_url,
        summary = EXCLUDED.summary,
        achievements = EXCLUDED.achievements,
        preferred_roles = EXCLUDED.preferred_roles,
        preferred_locations = EXCLUDED.preferred_locations,
        resume_path = EXCLUDED.resume_path,
        resume_filename = EXCLUDED.resume_filename,
        resume_mime = EXCLUDED.resume_mime,
        resume_size = EXCLUDED.resume_size,
        updated_at = EXCLUDED.updated_at
      RETURNING *`,
      [
        user.id,
        merged.fullName,
        merged.email,
        merged.phone,
        merged.location,
        merged.dateOfBirth,
        merged.gender,
        merged.nationality,
        merged.languagesKnown,
        merged.streetAddress,
        merged.state,
        merged.country,
        merged.postalCode,
        merged.headline,
        merged.currentCompany,
        merged.yearsExperience,
        merged.skills,
        merged.currentCtc,
        merged.expectedCtc,
        merged.noticePeriod,
        merged.highestDegree,
        merged.fieldOfStudy,
        merged.university,
        merged.graduationYear,
        merged.cgpaOrPercentage,
        merged.workAuthorization,
        merged.requiresSponsorship,
        merged.willingToRelocate,
        merged.workModePreference,
        merged.disabilityStatus,
        merged.veteranStatus,
        merged.linkedinUrl,
        merged.githubUrl,
        merged.portfolioUrl,
        merged.summary,
        merged.achievements,
        merged.preferredRoles,
        merged.preferredLocations,
        merged.resumePath,
        merged.resumeFilename,
        merged.resumeMime,
        merged.resumeSize,
        merged.updatedAt,
      ],
    );
    return res.rows[0] ? mapProfileRow(res.rows[0]) : merged;
  }

  async saveResumeFile(
    user: AuthUser,
    file: { safeName: string; mimeType: string; buffer: Buffer },
  ): Promise<CandidateProfile> {
    await this.ensureReady();
    const now = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO public.resume_files (user_id, filename, mime_type, size_bytes, file_data, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET
         filename = EXCLUDED.filename,
         mime_type = EXCLUDED.mime_type,
         size_bytes = EXCLUDED.size_bytes,
         file_data = EXCLUDED.file_data,
         updated_at = EXCLUDED.updated_at`,
      [user.id, file.safeName, file.mimeType, file.buffer.length, file.buffer, now],
    );

    return this.upsertProfile(user, {
      resumePath: `db://resume_files/${user.id}/${file.safeName}`,
      resumeFilename: file.safeName,
      resumeMime: file.mimeType,
      resumeSize: file.buffer.length,
    });
  }

  async readResumeFile(
    userId: string,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
    await this.ensureReady();
    const res = await this.pool.query<{
      filename: string;
      mime_type: string;
      file_data: Buffer;
    }>(
      'SELECT filename, mime_type, file_data FROM public.resume_files WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    const row = res.rows[0];
    if (!row || !row.file_data) return null;
    const buffer = Buffer.isBuffer(row.file_data) ? row.file_data : Buffer.from(row.file_data);
    return {
      buffer,
      filename: row.filename || 'resume.pdf',
      mimeType: row.mime_type || 'application/octet-stream',
    };
  }

  async getPlatforms(user: AuthUser): Promise<PlatformConnection[]> {
    await this.ensureReady();
    const [connRes, sessRes] = await Promise.all([
      this.pool.query(
        'SELECT user_id, platform, is_selected, session_saved, last_used_at FROM public.platform_connections WHERE user_id = $1',
        [user.id],
      ),
      this.pool.query<{ platform: string }>(
        'SELECT platform FROM public.portal_sessions WHERE user_id = $1',
        [user.id],
      ),
    ]);

    const savedSet = new Set(sessRes.rows.map((r) => normalizePlatform(r.platform)));
    const rows: PlatformConnection[] = connRes.rows.map((r) => ({
      userId: String(r.user_id),
      platform: normalizePlatform(r.platform),
      isSelected: Boolean(r.is_selected),
      sessionSaved: Boolean(r.session_saved),
      lastUsedAt: r.last_used_at ? toIsoString(r.last_used_at) : null,
    }));

    return PLATFORM_IDS.map((platform) => {
      const existing = rows.find((r) => r.platform === platform);
      return {
        userId: user.id,
        platform,
        isSelected: existing?.isSelected ?? false,
        sessionSaved: Boolean(existing?.sessionSaved || savedSet.has(platform)),
        lastUsedAt: existing?.lastUsedAt ?? null,
      };
    });
  }

  async upsertPlatformConnection(
    user: AuthUser,
    platform: PlatformName,
    patch: { isSelected?: boolean; sessionSaved?: boolean; lastUsedAt?: string | null },
  ): Promise<PlatformConnection[]> {
    await this.ensureReady();
    const now = new Date().toISOString();

    if (patch.isSelected) {
      await this.pool.query(
        'UPDATE public.platform_connections SET is_selected = (platform = $2), updated_at = $3 WHERE user_id = $1',
        [user.id, platform, now],
      );
    }

    await this.pool.query(
      `INSERT INTO public.platform_connections (user_id, platform, is_selected, session_saved, last_used_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, platform) DO UPDATE SET
         is_selected = CASE WHEN $7::boolean THEN $3 ELSE public.platform_connections.is_selected END,
         session_saved = COALESCE($8::boolean, public.platform_connections.session_saved),
         last_used_at = COALESCE($9::timestamptz, public.platform_connections.last_used_at),
         updated_at = $6`,
      [
        user.id,
        platform,
        Boolean(patch.isSelected),
        patch.sessionSaved ?? false,
        patch.lastUsedAt ?? null,
        now,
        patch.isSelected !== undefined,
        patch.sessionSaved ?? null,
        patch.lastUsedAt ?? null,
      ],
    );

    return this.getPlatforms(user);
  }

  async savePortalSession(
    user: AuthUser,
    platform: PlatformName,
    state: PortalStorageState,
  ): Promise<void> {
    await this.ensureReady();
    const now = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO public.portal_sessions (user_id, platform, storage_state, updated_at)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (user_id, platform) DO UPDATE SET
         storage_state = EXCLUDED.storage_state,
         updated_at = EXCLUDED.updated_at`,
      [user.id, platform, JSON.stringify(state), now],
    );
  }

  async loadPortalSession(userId: string, platform: PlatformName): Promise<PortalStorageState | null> {
    await this.ensureReady();
    const res = await this.pool.query<{ storage_state: PortalStorageState }>(
      'SELECT storage_state FROM public.portal_sessions WHERE user_id = $1 AND platform = $2 LIMIT 1',
      [userId, platform],
    );
    const raw = res.rows[0]?.storage_state;
    if (!raw || typeof raw !== 'object') return null;
    return {
      cookies: Array.isArray(raw.cookies) ? raw.cookies : [],
      origins: Array.isArray(raw.origins) ? raw.origins : undefined,
    };
  }

  async listJobs(
    user: AuthUser,
    filters: { platform?: PlatformName; status?: JobStatus } = {},
  ): Promise<JobOpening[]> {
    await this.ensureReady();
    const params: unknown[] = [user.id];
    const where: string[] = ['user_id = $1'];
    if (filters.platform) {
      params.push(filters.platform);
      where.push(`platform = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      where.push(`status = $${params.length}`);
    }
    const res = await this.pool.query(
      `SELECT * FROM public.job_openings WHERE ${where.join(' AND ')} ORDER BY created_at DESC`,
      params,
    );
    return res.rows.map((r) => mapJobRow(r));
  }

  async getJob(user: AuthUser, jobId: string): Promise<JobOpening | null> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.job_openings WHERE id = $1 AND user_id = $2 LIMIT 1',
      [jobId, user.id],
    );
    return res.rows[0] ? mapJobRow(res.rows[0]) : null;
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
    await this.ensureReady();
    const existing = await this.listJobs(user);
    const seen = new Set(existing.map((j) => `${j.platform}:${j.jobUrl}`));
    const now = new Date().toISOString();

    const created: JobOpening[] = [];
    for (const item of items) {
      const key = `${item.platform}:${item.jobUrl}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const id = crypto.randomUUID();
      const res = await this.pool.query(
        `INSERT INTO public.job_openings (
          id, user_id, platform, title, company, location, salary, recruiter_contact,
          job_url, external_id, description, status, notes, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14)
        ON CONFLICT (user_id, platform, job_url) DO NOTHING
        RETURNING *`,
        [
          id,
          user.id,
          item.platform,
          item.title,
          item.company ?? '',
          item.location ?? '',
          item.salary ?? '',
          item.recruiterContact ?? '',
          item.jobUrl,
          item.externalId ?? '',
          item.description ?? '',
          item.status ?? 'queued',
          item.notes ?? '',
          now,
        ],
      );
      if (res.rows[0]) {
        created.push(mapJobRow(res.rows[0]));
      }
    }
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
    await this.ensureReady();
    const now = new Date().toISOString();
    const appliedAt =
      patch.status === 'applied' ? (patch.appliedAt ?? now) : patch.appliedAt;

    const sets: string[] = ['updated_at = $3'];
    const params: unknown[] = [jobId, user.id, now];

    const addField = (col: string, val: unknown) => {
      if (val !== undefined) {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      }
    };
    addField('status', patch.status);
    addField('notes', patch.notes);
    addField('title', patch.title);
    addField('company', patch.company);
    addField('location', patch.location);
    addField('recruiter_contact', patch.recruiterContact);
    addField('applied_at', appliedAt);

    const res = await this.pool.query(
      `UPDATE public.job_openings SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2 RETURNING *`,
      params,
    );
    return res.rows[0] ? mapJobRow(res.rows[0]) : null;
  }

  async deleteJob(user: AuthUser, jobId: string): Promise<boolean> {
    await this.ensureReady();
    const res = await this.pool.query(
      'DELETE FROM public.job_openings WHERE id = $1 AND user_id = $2',
      [jobId, user.id],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async createRun(user: AuthUser, platform: PlatformName, totalJobs: number): Promise<ApplyRun> {
    await this.ensureReady();
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `INSERT INTO public.apply_runs (id, user_id, platform, status, total_jobs, started_at)
       VALUES ($1, $2, $3, 'running', $4, $5)
       RETURNING *`,
      [crypto.randomUUID(), user.id, platform, totalJobs, now],
    );
    return mapRunRow(res.rows[0]);
  }

  async updateRun(user: AuthUser, runId: string, patch: Partial<ApplyRun>): Promise<ApplyRun | null> {
    await this.ensureReady();
    const sets: string[] = [];
    const params: unknown[] = [runId, user.id];

    const addField = (col: string, val: unknown) => {
      if (val !== undefined) {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      }
    };
    addField('status', patch.status);
    addField('completed_jobs', patch.completedJobs);
    addField('applied_count', patch.appliedCount);
    addField('captcha_paused_count', patch.captchaPausedCount);
    addField('current_job_id', patch.currentJobId);
    addField('finished_at', patch.finishedAt);

    if (sets.length === 0) {
      const existing = await this.pool.query(
        'SELECT * FROM public.apply_runs WHERE id = $1 AND user_id = $2 LIMIT 1',
        [runId, user.id],
      );
      return existing.rows[0] ? mapRunRow(existing.rows[0]) : null;
    }

    const res = await this.pool.query(
      `UPDATE public.apply_runs SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2 RETURNING *`,
      params,
    );
    return res.rows[0] ? mapRunRow(res.rows[0]) : null;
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
    await this.ensureReady();
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `INSERT INTO public.apply_events (id, run_id, job_id, user_id, level, event_type, message, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        crypto.randomUUID(),
        input.runId,
        input.jobId ?? null,
        user.id,
        input.level,
        input.eventType,
        input.message,
        now,
      ],
    );
    return mapEventRow(res.rows[0]);
  }

  async listRecentRuns(user: AuthUser, limit = 10): Promise<ApplyRun[]> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.apply_runs WHERE user_id = $1 ORDER BY started_at DESC LIMIT $2',
      [user.id, limit],
    );
    return res.rows.map((r) => mapRunRow(r));
  }

  async getAgentConfigView(userId: string): Promise<AgentConfigView> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.agent_configs WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    const row = res.rows[0];
    if (!row) {
      return {
        provider: 'builtin',
        model: '',
        baseUrl: '',
        hasApiKey: false,
        apiKeyPreview: '',
        updatedAt: new Date().toISOString(),
      };
    }
    const plain = decryptSecret(String(row.encrypted_api_key ?? ''));
    return {
      provider: normalizeAgentProvider(row.provider),
      model: String(row.model ?? ''),
      baseUrl: String(row.base_url ?? ''),
      hasApiKey: Boolean(plain),
      apiKeyPreview: maskSecret(plain),
      updatedAt: toIsoString(row.updated_at),
    };
  }

  async getDecryptedAgentConfig(
    userId: string,
  ): Promise<{ provider: AgentProviderId; model: string; baseUrl: string; apiKey: string }> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.agent_configs WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    const row = res.rows[0];
    if (!row) {
      return { provider: 'builtin', model: '', baseUrl: '', apiKey: '' };
    }
    return {
      provider: normalizeAgentProvider(row.provider),
      model: String(row.model ?? ''),
      baseUrl: String(row.base_url ?? ''),
      apiKey: agentKeyFor(row.provider, String(row.encrypted_api_key ?? '')),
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
    await this.ensureReady();
    const existingRes = await this.pool.query<{
      model: string;
      base_url: string;
      encrypted_api_key: string;
    }>('SELECT model, base_url, encrypted_api_key FROM public.agent_configs WHERE user_id = $1 LIMIT 1', [
      userId,
    ]);
    const existing = existingRes.rows[0];
    let encryptedApiKey = existing?.encrypted_api_key ?? '';
    if (input.clearKey) {
      encryptedApiKey = '';
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      encryptedApiKey = encryptSecret(input.apiKey.trim());
    }

    const model = input.model !== undefined ? input.model.trim() : (existing?.model ?? '');
    const baseUrl = input.baseUrl !== undefined ? input.baseUrl.trim() : (existing?.base_url ?? '');
    const now = new Date().toISOString();

    await this.pool.query(
      `INSERT INTO public.agent_configs (user_id, provider, model, base_url, encrypted_api_key, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET
         provider = EXCLUDED.provider,
         model = EXCLUDED.model,
         base_url = EXCLUDED.base_url,
         encrypted_api_key = EXCLUDED.encrypted_api_key,
         updated_at = EXCLUDED.updated_at`,
      [userId, input.provider, model, baseUrl, encryptedApiKey, now],
    );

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

  async listTrainedAnswers(userId: string): Promise<AgentTrainedAnswer[]> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.trained_answers WHERE user_id = $1 ORDER BY confidence DESC, updated_at DESC',
      [userId],
    );
    return res.rows.map((r) => mapTrainedAnswerRow(r));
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
    await this.ensureReady();
    const now = new Date().toISOString();
    const pattern = input.questionPattern.replace(/\s+/g, ' ').trim();
    const answer = input.answer.trim();
    const normPattern = pattern.toLowerCase();
    const scope = input.platformScope ?? 'global';
    const initialConfidence = input.category === 'learned' ? 0.55 : 0.75;

    const existing = await this.pool.query(
      'SELECT * FROM public.trained_answers WHERE user_id = $1 AND lower(question_pattern) = $2 AND platform_scope = $3 LIMIT 1',
      [userId, normPattern, scope],
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      const nextConf = Math.min(0.95, Number(((Number(row.confidence ?? 0.65)) + 0.1).toFixed(2)));
      const updated = await this.pool.query(
        `UPDATE public.trained_answers
         SET answer = $2,
             category = $3,
             match_mode = $4,
             confidence = $5,
             updated_at = $6
         WHERE id = $1
         RETURNING *`,
        [
          row.id,
          answer,
          input.category?.trim() || String(row.category ?? 'custom'),
          input.matchMode ?? String(row.match_mode ?? 'contains'),
          nextConf,
          now,
        ],
      );
      return mapTrainedAnswerRow(updated.rows[0]);
    }

    const res = await this.pool.query(
      `INSERT INTO public.trained_answers (
        id, user_id, question_pattern, answer, category, match_mode, platform_scope, confidence, hit_count, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9)
      RETURNING *`,
      [
        crypto.randomUUID(),
        userId,
        pattern,
        answer,
        input.category?.trim() || 'custom',
        input.matchMode ?? 'contains',
        scope,
        initialConfidence,
        now,
      ],
    );
    return mapTrainedAnswerRow(res.rows[0]);
  }

  async recordTrainedAnswerHit(userId: string, ruleId: string): Promise<void> {
    await this.ensureReady();
    await this.pool.query(
      `UPDATE public.trained_answers
       SET hit_count = hit_count + 1,
           confidence = LEAST(0.95, ROUND((confidence + 0.05)::numeric, 2)::double precision)
       WHERE user_id = $1 AND id = $2`,
      [userId, ruleId],
    );
  }

  async deleteTrainedAnswer(userId: string, id: string): Promise<boolean> {
    await this.ensureReady();
    const res = await this.pool.query(
      'DELETE FROM public.trained_answers WHERE user_id = $1 AND id = $2',
      [userId, id],
    );
    return (res.rowCount ?? 0) > 0;
  }

  // ---- Email Outreach Settings & Queue ----

  async getEmailOutreachSettingsView(
    userId: string,
    fallbackEmail = '',
  ): Promise<EmailOutreachSettingsView> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.email_outreach_settings WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    if (!res.rows[0]) {
      return defaultEmailOutreachSettingsView(fallbackEmail);
    }
    return mapEmailOutreachSettingsView(res.rows[0]);
  }

  async getDecryptedEmailOutreachSettings(
    userId: string,
    fallbackEmail = '',
  ): Promise<DecryptedEmailOutreachSettings> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.email_outreach_settings WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    if (!res.rows[0]) {
      return {
        ...defaultEmailOutreachSettingsView(fallbackEmail),
        smtpPass: '',
        telegramBotToken: '',
      };
    }
    const view = mapEmailOutreachSettingsView(res.rows[0]);
    return {
      ...view,
      smtpPass: decryptSecret(String(res.rows[0].encrypted_smtp_pass ?? '')),
      telegramBotToken: decryptSecret(String(res.rows[0].encrypted_telegram_bot_token ?? '')),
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
      scanStartMinute?: number;
      scanEndHour?: number;
      scanEndMinute?: number;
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
      publicFeedsEnabled?: string[];
      jobAlertImapEnabled?: boolean;
      telegramBotToken?: string;
      clearTelegramToken?: boolean;
      telegramChatId?: string;
      alertWebhookUrl?: string;
    },
    fallbackEmail = '',
  ): Promise<EmailOutreachSettingsView> {
    await this.ensureReady();
    const existingRes = await this.pool.query(
      'SELECT * FROM public.email_outreach_settings WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    const existing = existingRes.rows[0];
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
    const sendMode = normalizeEmailSendMode(input.sendMode ?? existing?.send_mode);
    const dailyLimit = Math.max(
      1,
      Math.min(200, input.dailyLimit ?? Number(existing?.daily_limit ?? 20)),
    );
    const minDelaySeconds = Math.max(
      0,
      Math.min(300, input.minDelaySeconds ?? Number(existing?.min_delay_seconds ?? 15)),
    );
    const useLlmPersonalize =
      input.useLlmPersonalize !== undefined
        ? input.useLlmPersonalize
        : existing
          ? Boolean(existing.use_llm_personalize)
          : true;
    const attachResume =
      input.attachResume !== undefined
        ? input.attachResume
        : existing
          ? Boolean(existing.attach_resume)
          : true;
    const automationEnabled =
      input.automationEnabled !== undefined
        ? input.automationEnabled
        : existing
          ? Boolean(existing.automation_enabled)
          : false;
    const automationTimezone =
      input.automationTimezone !== undefined
        ? input.automationTimezone.trim() || DEFAULT_AUTOMATION_TIMEZONE
        : String(existing?.automation_timezone ?? '').trim() || DEFAULT_AUTOMATION_TIMEZONE;
    const scanStartHour = Math.max(
      0,
      Math.min(23, input.scanStartHour ?? (existing ? Number(existing.scan_start_hour ?? 4) : 4)),
    );
    const scanEndHour = Math.max(
      0,
      Math.min(23, input.scanEndHour ?? (existing ? Number(existing.scan_end_hour ?? 7) : 7)),
    );
    const automationPlatforms =
      input.automationPlatforms !== undefined
        ? normalizePlatformsArray(input.automationPlatforms)
        : normalizePlatformsArray(existing?.automation_platforms);
    const automationKeywords =
      input.automationKeywords !== undefined
        ? normalizeStringArray(input.automationKeywords)
        : normalizeStringArray(existing?.automation_keywords);
    const automationMaxScrolls = Math.max(
      0,
      Math.min(
        6,
        input.automationMaxScrolls ?? (existing ? Number(existing.automation_max_scrolls ?? 3) : 3),
      ),
    );
    const lastScanDate =
      input.lastScanDate !== undefined ? input.lastScanDate : String(existing?.last_scan_date ?? '');
    const lastApplyDate =
      input.lastApplyDate !== undefined
        ? input.lastApplyDate
        : String(existing?.last_apply_date ?? '');
    const automationPhase = normalizeAutomationPhase(
      input.automationPhase ?? existing?.automation_phase,
    );
    const automationStatusMessage =
      input.automationStatusMessage !== undefined
        ? input.automationStatusMessage
        : String(existing?.automation_status_message ?? '');
    const digestEmailEnabled =
      input.digestEmailEnabled !== undefined
        ? input.digestEmailEnabled
        : Boolean(existing?.digest_email_enabled);
    const digestRecipientEmail =
      input.digestRecipientEmail !== undefined
        ? input.digestRecipientEmail.trim()
        : String(existing?.digest_recipient_email ?? '');
    const imapSyncEnabled =
      input.imapSyncEnabled !== undefined
        ? input.imapSyncEnabled
        : Boolean(existing?.imap_sync_enabled);
    const imapHost =
      input.imapHost !== undefined
        ? input.imapHost.trim()
        : String(existing?.imap_host ?? '');
    const imapPort = Math.max(
      1,
      Math.min(65535, input.imapPort ?? (Number(existing?.imap_port ?? 993) || 993)),
    );
    const imapSecure =
      input.imapSecure !== undefined
        ? input.imapSecure
        : existing
          ? Boolean(existing.imap_secure)
          : true;
    const lastImapSyncAt =
      input.lastImapSyncAt !== undefined
        ? input.lastImapSyncAt
        : (existing?.last_imap_sync_at ? toIsoString(existing.last_imap_sync_at) : null);
    const minMatchScore = Math.max(
      0,
      Math.min(100, input.minMatchScore ?? (existing ? (Number(existing.min_match_score ?? 0) || 0) : 50)),
    );
    const now = new Date().toISOString();

    const saved = await this.pool.query(
      `INSERT INTO public.email_outreach_settings (
        user_id, smtp_host, smtp_port, smtp_secure, smtp_user, encrypted_smtp_pass,
        from_name, from_email, template_subject, template_body, send_mode,
        daily_limit, min_delay_seconds, use_llm_personalize, attach_resume,
        automation_enabled, automation_timezone, scan_start_hour, scan_end_hour,
        automation_platforms, automation_keywords, automation_max_scrolls,
        last_scan_date, last_apply_date, automation_phase, automation_status_message,
        digest_email_enabled, digest_recipient_email, imap_sync_enabled, imap_host,
        imap_port, imap_secure, last_imap_sync_at, min_match_score, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35)
      ON CONFLICT (user_id) DO UPDATE SET
        smtp_host = EXCLUDED.smtp_host,
        smtp_port = EXCLUDED.smtp_port,
        smtp_secure = EXCLUDED.smtp_secure,
        smtp_user = EXCLUDED.smtp_user,
        encrypted_smtp_pass = EXCLUDED.encrypted_smtp_pass,
        from_name = EXCLUDED.from_name,
        from_email = EXCLUDED.from_email,
        template_subject = EXCLUDED.template_subject,
        template_body = EXCLUDED.template_body,
        send_mode = EXCLUDED.send_mode,
        daily_limit = EXCLUDED.daily_limit,
        min_delay_seconds = EXCLUDED.min_delay_seconds,
        use_llm_personalize = EXCLUDED.use_llm_personalize,
        attach_resume = EXCLUDED.attach_resume,
        automation_enabled = EXCLUDED.automation_enabled,
        automation_timezone = EXCLUDED.automation_timezone,
        scan_start_hour = EXCLUDED.scan_start_hour,
        scan_end_hour = EXCLUDED.scan_end_hour,
        automation_platforms = EXCLUDED.automation_platforms,
        automation_keywords = EXCLUDED.automation_keywords,
        automation_max_scrolls = EXCLUDED.automation_max_scrolls,
        last_scan_date = EXCLUDED.last_scan_date,
        last_apply_date = EXCLUDED.last_apply_date,
        automation_phase = EXCLUDED.automation_phase,
        automation_status_message = EXCLUDED.automation_status_message,
        digest_email_enabled = EXCLUDED.digest_email_enabled,
        digest_recipient_email = EXCLUDED.digest_recipient_email,
        imap_sync_enabled = EXCLUDED.imap_sync_enabled,
        imap_host = EXCLUDED.imap_host,
        imap_port = EXCLUDED.imap_port,
        imap_secure = EXCLUDED.imap_secure,
        last_imap_sync_at = EXCLUDED.last_imap_sync_at,
        min_match_score = EXCLUDED.min_match_score,
        updated_at = EXCLUDED.updated_at
      RETURNING *`,
      [
        userId,
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        encryptedSmtpPass,
        fromName,
        fromEmail,
        templateSubject,
        templateBody,
        sendMode,
        dailyLimit,
        minDelaySeconds,
        useLlmPersonalize,
        attachResume,
        automationEnabled,
        automationTimezone,
        scanStartHour,
        scanEndHour,
        automationPlatforms,
        automationKeywords,
        automationMaxScrolls,
        lastScanDate,
        lastApplyDate,
        automationPhase,
        automationStatusMessage,
        digestEmailEnabled,
        digestRecipientEmail,
        imapSyncEnabled,
        imapHost,
        imapPort,
        imapSecure,
        lastImapSyncAt,
        minMatchScore,
        now,
      ],
    );
    const extSets: string[] = [];
    const extVals: unknown[] = [userId];
    const addExt = (col: string, val: unknown) => {
      if (val !== undefined) {
        extVals.push(val);
        extSets.push(`${col} = $${extVals.length}`);
      }
    };
    addExt('follow_up_enabled', input.followUpEnabled);
    addExt('follow_up_days', input.followUpDays);
    addExt('max_follow_ups', input.maxFollowUps);
    if (input.followUpTemplate !== undefined) {
      addExt('follow_up_template', input.followUpTemplate.trim() || DEFAULT_FOLLOW_UP_TEMPLATE);
    }
    addExt('warmup_enabled', input.warmupEnabled);
    addExt('warmup_start_cap', input.warmupStartCap);
    addExt('warmup_step_per_day', input.warmupStepPerDay);
    addExt('send_window_enabled', input.sendWindowEnabled);
    addExt(
      'scan_start_minute',
      input.scanStartMinute !== undefined
        ? Math.max(0, Math.min(59, Math.trunc(input.scanStartMinute)))
        : undefined,
    );
    addExt(
      'scan_end_minute',
      input.scanEndMinute !== undefined
        ? Math.max(0, Math.min(59, Math.trunc(input.scanEndMinute)))
        : undefined,
    );
    addExt('send_window_start_hour', input.sendWindowStartHour);
    addExt(
      'send_window_start_minute',
      input.sendWindowStartMinute !== undefined
        ? Math.max(0, Math.min(59, Math.trunc(input.sendWindowStartMinute)))
        : undefined,
    );
    addExt('send_window_end_hour', input.sendWindowEndHour);
    addExt(
      'send_window_end_minute',
      input.sendWindowEndMinute !== undefined
        ? Math.max(0, Math.min(59, Math.trunc(input.sendWindowEndMinute)))
        : undefined,
    );
    addExt('preflight_mx_enabled', input.preflightMxEnabled);
    addExt('auto_attach_cover_letter', input.autoAttachCoverLetter);
    addExt('auto_pick_resume', input.autoPickResume);
    addExt('min_expected_inr_lpa', input.minExpectedInrLpa);
    addExt('min_expected_usd_annual', input.minExpectedUsdAnnual);
    addExt('max_job_age_days', input.maxJobAgeDays);
    addExt(
      'ats_board_targets',
      input.atsBoardTargets !== undefined ? normalizeStringArray(input.atsBoardTargets) : undefined,
    );
    addExt(
      'public_feeds_enabled',
      input.publicFeedsEnabled !== undefined ? normalizeStringArray(input.publicFeedsEnabled) : undefined,
    );
    addExt('job_alert_imap_enabled', input.jobAlertImapEnabled);
    if (input.clearTelegramToken) {
      addExt('encrypted_telegram_bot_token', '');
    } else if (typeof input.telegramBotToken === 'string' && input.telegramBotToken.trim()) {
      addExt('encrypted_telegram_bot_token', encryptSecret(input.telegramBotToken.trim()));
    }
    addExt('telegram_chat_id', input.telegramChatId?.trim());
    addExt('alert_webhook_url', input.alertWebhookUrl?.trim());

    if (extSets.length > 0) {
      const updatedExt = await this.pool.query(
        `UPDATE public.email_outreach_settings SET ${extSets.join(', ')} WHERE user_id = $1 RETURNING *`,
        extVals,
      );
      if (updatedExt.rows[0]) {
        return mapEmailOutreachSettingsView(updatedExt.rows[0]);
      }
    }

    return mapEmailOutreachSettingsView(saved.rows[0]);
  }

  async listEmailOutreachItems(
    userId: string,
    status?: EmailOutreachStatus,
  ): Promise<EmailOutreachItem[]> {
    await this.ensureReady();
    const res = status
      ? await this.pool.query(
          'SELECT * FROM public.email_outreach_items WHERE user_id = $1 AND status = $2 ORDER BY created_at DESC',
          [userId, status],
        )
      : await this.pool.query(
          'SELECT * FROM public.email_outreach_items WHERE user_id = $1 ORDER BY created_at DESC',
          [userId],
        );
    return res.rows.map((r) => mapEmailOutreachItemRow(r));
  }

  async getEmailOutreachItem(userId: string, id: string): Promise<EmailOutreachItem | null> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.email_outreach_items WHERE user_id = $1 AND id = $2 LIMIT 1',
      [userId, id],
    );
    return res.rows[0] ? mapEmailOutreachItemRow(res.rows[0]) : null;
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
    await this.ensureReady();
    const existingRes = await this.pool.query<{ recipient_email: string }>(
      'SELECT recipient_email FROM public.email_outreach_items WHERE user_id = $1',
      [userId],
    );
    const seen = new Set(
      existingRes.rows.map((r) => String(r.recipient_email ?? '').trim().toLowerCase()),
    );
    const added: EmailOutreachItem[] = [];
    const skippedDuplicates: string[] = [];
    const now = new Date().toISOString();

    for (const item of items) {
      const email = item.recipientEmail.trim().toLowerCase();
      if (!email) continue;
      if (seen.has(email)) {
        skippedDuplicates.push(email);
        continue;
      }
      seen.add(email);
      const res = await this.pool.query(
        `INSERT INTO public.email_outreach_items (
          id, user_id, platform, source_type, source_url, source_snippet,
          recipient_email, recipient_name, company, role, location, contact_phone,
          subject, body, status, used_llm, attached_resume_name, error_message,
          message_id, reply_status, reply_snippet, replied_at, match_score, match_reasons,
          sent_at, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'','','','none','',NULL,$17,$18,NULL,$19,$19)
        ON CONFLICT (user_id, lower(recipient_email)) DO NOTHING
        RETURNING *`,
        [
          crypto.randomUUID(),
          userId,
          item.platform,
          item.sourceType,
          item.sourceUrl,
          item.sourceSnippet,
          email,
          item.recipientName,
          item.company,
          item.role,
          item.location ?? '',
          item.contactPhone ?? '',
          item.subject,
          item.body,
          item.status ?? 'draft',
          item.usedLlm,
          Math.max(0, Math.min(100, Math.round(item.matchScore ?? 0))),
          normalizeStringArray(item.matchReasons),
          now,
        ],
      );
      if (res.rows[0]) {
        added.push(mapEmailOutreachItemRow(res.rows[0]));
      } else {
        skippedDuplicates.push(email);
      }
    }

    return { added, skippedDuplicates };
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
        | 'replyCategory'
        | 'replySnippet'
        | 'suggestedReply'
        | 'meetingUrl'
        | 'interviewAt'
        | 'interviewSource'
        | 'followUpCount'
        | 'lastFollowUpAt'
        | 'resumeVariantId'
        | 'coverLetterAttached'
        | 'repliedAt'
        | 'matchScore'
        | 'matchReasons'
        | 'sentAt'
      >
    >,
  ): Promise<EmailOutreachItem | null> {
    await this.ensureReady();
    const sets: string[] = [];
    const values: unknown[] = [userId, id];
    const add = (col: string, val: unknown) => {
      if (val !== undefined) {
        values.push(val);
        sets.push(`${col} = $${values.length}`);
      }
    };
    add('recipient_name', patch.recipientName);
    add('company', patch.company);
    add('role', patch.role);
    add('location', patch.location);
    add('contact_phone', patch.contactPhone);
    add('subject', patch.subject);
    add('body', patch.body);
    add('status', patch.status);
    add('used_llm', patch.usedLlm);
    add('attached_resume_name', patch.attachedResumeName);
    add('error_message', patch.errorMessage);
    add('message_id', patch.messageId);
    add('reply_status', patch.replyStatus !== undefined ? normalizeReplyStatus(patch.replyStatus) : undefined);
    add('reply_category', patch.replyCategory !== undefined ? normalizeReplyCategory(patch.replyCategory) : undefined);
    add('reply_snippet', patch.replySnippet);
    add('suggested_reply', patch.suggestedReply);
    add('meeting_url', patch.meetingUrl);
    add('interview_at', patch.interviewAt);
    add('interview_source', patch.interviewSource);
    add('follow_up_count', patch.followUpCount);
    add('last_follow_up_at', patch.lastFollowUpAt);
    add('resume_variant_id', patch.resumeVariantId);
    add('cover_letter_attached', patch.coverLetterAttached);
    add('replied_at', patch.repliedAt);
    add(
      'match_score',
      patch.matchScore !== undefined ? Math.max(0, Math.min(100, Math.round(patch.matchScore))) : undefined,
    );
    add(
      'match_reasons',
      patch.matchReasons !== undefined ? normalizeStringArray(patch.matchReasons) : undefined,
    );
    add('sent_at', patch.sentAt);
    values.push(new Date().toISOString());
    sets.push(`updated_at = $${values.length}`);

    const res = await this.pool.query(
      `UPDATE public.email_outreach_items SET ${sets.join(', ')} WHERE user_id = $1 AND id = $2 RETURNING *`,
      values,
    );
    return res.rows[0] ? mapEmailOutreachItemRow(res.rows[0]) : null;
  }

  async deleteEmailOutreachItem(userId: string, id: string): Promise<boolean> {
    await this.ensureReady();
    const res = await this.pool.query(
      'DELETE FROM public.email_outreach_items WHERE user_id = $1 AND id = $2',
      [userId, id],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async countSentEmailOutreachSince(userId: string, sinceIso: string): Promise<number> {
    await this.ensureReady();
    const res = await this.pool.query<{ count: string | number }>(
      `SELECT COUNT(*)::int AS count FROM public.email_outreach_items
       WHERE user_id = $1 AND status = 'sent' AND sent_at >= $2`,
      [userId, sinceIso],
    );
    return Number(res.rows[0]?.count ?? 0);
  }

  // ---- Phone-only Hiring Leads ----

  async listPhoneOutreachLeads(
    userId: string,
    status?: PhoneLeadStatus,
  ): Promise<PhoneOutreachLead[]> {
    await this.ensureReady();
    const res = status
      ? await this.pool.query(
          'SELECT * FROM public.phone_outreach_leads WHERE user_id = $1 AND status = $2 ORDER BY created_at DESC',
          [userId, status],
        )
      : await this.pool.query(
          'SELECT * FROM public.phone_outreach_leads WHERE user_id = $1 ORDER BY created_at DESC',
          [userId],
        );
    return res.rows.map((r) => mapPhoneOutreachLeadRow(r));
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
    await this.ensureReady();
    const existingRes = await this.pool.query<{ normalized_phone: string }>(
      'SELECT normalized_phone FROM public.phone_outreach_leads WHERE user_id = $1',
      [userId],
    );
    const seen = new Set(existingRes.rows.map((r) => String(r.normalized_phone ?? '').trim()));
    const added: PhoneOutreachLead[] = [];
    const skippedDuplicates: string[] = [];
    const now = new Date().toISOString();

    for (const lead of leads) {
      const norm = lead.normalizedPhone.trim();
      if (!norm) continue;
      if (seen.has(norm)) {
        skippedDuplicates.push(norm);
        continue;
      }
      seen.add(norm);
      const res = await this.pool.query(
        `INSERT INTO public.phone_outreach_leads (
          id, user_id, platform, source_type, source_url, source_snippet,
          phone_number, normalized_phone, contact_name, company, role, location,
          status, notes, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'new',$13,$14,$14)
        ON CONFLICT (user_id, normalized_phone) DO NOTHING
        RETURNING *`,
        [
          crypto.randomUUID(),
          userId,
          lead.platform,
          lead.sourceType,
          lead.sourceUrl,
          lead.sourceSnippet,
          lead.phoneNumber,
          norm,
          lead.contactName,
          lead.company,
          lead.role,
          lead.location,
          lead.notes ?? '',
          now,
        ],
      );
      if (res.rows[0]) {
        added.push(mapPhoneOutreachLeadRow(res.rows[0]));
      } else {
        skippedDuplicates.push(norm);
      }
    }
    return { added, skippedDuplicates };
  }

  async updatePhoneOutreachLead(
    userId: string,
    id: string,
    patch: Partial<
      Pick<PhoneOutreachLead, 'contactName' | 'company' | 'role' | 'location' | 'status' | 'notes'>
    >,
  ): Promise<PhoneOutreachLead | null> {
    await this.ensureReady();
    const sets: string[] = [];
    const values: unknown[] = [userId, id];
    const add = (col: string, val: unknown) => {
      if (val !== undefined) {
        values.push(val);
        sets.push(`${col} = $${values.length}`);
      }
    };
    add('contact_name', patch.contactName);
    add('company', patch.company);
    add('role', patch.role);
    add('location', patch.location);
    add('status', patch.status);
    add('notes', patch.notes);
    values.push(new Date().toISOString());
    sets.push(`updated_at = $${values.length}`);

    const res = await this.pool.query(
      `UPDATE public.phone_outreach_leads SET ${sets.join(', ')} WHERE user_id = $1 AND id = $2 RETURNING *`,
      values,
    );
    return res.rows[0] ? mapPhoneOutreachLeadRow(res.rows[0]) : null;
  }

  async deletePhoneOutreachLead(userId: string, id: string): Promise<boolean> {
    await this.ensureReady();
    const res = await this.pool.query(
      'DELETE FROM public.phone_outreach_leads WHERE user_id = $1 AND id = $2',
      [userId, id],
    );
    return (res.rowCount ?? 0) > 0;
  }

  // ---- Automation Run Reports & Enabled Users ----

  async listAutomationRunReports(userId: string, limit = 20): Promise<AutomationRunReport[]> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.automation_run_reports WHERE user_id = $1 ORDER BY started_at DESC LIMIT $2',
      [userId, Math.max(1, Math.min(100, limit))],
    );
    return res.rows.map((r) => mapAutomationRunReportRow(r));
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
    await this.ensureReady();
    const res = await this.pool.query(
      `INSERT INTO public.automation_run_reports (
        id, user_id, run_date, trigger_type, phase, started_at, finished_at,
        scan_keywords, platforms_scanned, emails_found, drafts_added, phone_leads_saved,
        duplicates_skipped, applied_count, failed_count, skipped_count, daily_cap_hit,
        applied_companies, not_applied_items, gate_notes, summary
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19::jsonb,$20::jsonb,$21)
      RETURNING *`,
      [
        crypto.randomUUID(),
        userId,
        report.runDate,
        report.triggerType,
        report.phase,
        report.startedAt,
        report.finishedAt,
        report.scanKeywords,
        report.platformsScanned,
        report.emailsFound,
        report.draftsAdded,
        report.phoneLeadsSaved,
        report.duplicatesSkipped,
        report.appliedCount,
        report.failedCount,
        report.skippedCount,
        report.dailyCapHit,
        JSON.stringify(report.appliedCompanies),
        JSON.stringify(report.notAppliedItems),
        JSON.stringify(report.gateNotes),
        report.summary,
      ],
    );
    return mapAutomationRunReportRow(res.rows[0]);
  }

  async listEnabledAutomationUsers(): Promise<Array<{ id: string; email: string }>> {
    await this.ensureReady();
    const res = await this.pool.query<{ user_id: string; email: string }>(
      `SELECT s.user_id, u.email
       FROM public.email_outreach_settings s
       JOIN public.app_users u ON u.id = s.user_id
       WHERE s.automation_enabled = true`,
    );
    return res.rows.map((r) => ({ id: String(r.user_id), email: String(r.email ?? '') }));
  }

  // ---- Distributed Scheduler Lease Locks ----

  async acquireSchedulerLease(
    lockKey: string,
    ownerId: string,
    ttlSeconds = 900,
  ): Promise<boolean> {
    await this.ensureReady();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Math.max(30, ttlSeconds) * 1000).toISOString();
    const res = await this.pool.query<{ lock_key: string }>(
      `INSERT INTO public.automation_scheduler_locks (lock_key, owner_id, expires_at, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (lock_key) DO UPDATE SET
         owner_id = EXCLUDED.owner_id,
         expires_at = EXCLUDED.expires_at,
         updated_at = EXCLUDED.updated_at
       WHERE public.automation_scheduler_locks.expires_at < $4
          OR public.automation_scheduler_locks.owner_id = $2
       RETURNING lock_key`,
      [lockKey, ownerId, expiresAt, now.toISOString()],
    );
    return Boolean(res.rows[0]);
  }

  async releaseSchedulerLease(lockKey: string, ownerId: string): Promise<void> {
    await this.ensureReady();
    await this.pool.query(
      'DELETE FROM public.automation_scheduler_locks WHERE lock_key = $1 AND owner_id = $2',
      [lockKey, ownerId],
    );
  }

  async getSchedulerRecord(
    lockKey: string,
  ): Promise<{ lockKey: string; ownerId: string; expiresAt: string } | null> {
    await this.ensureReady();
    const res = await this.pool.query<{ lock_key: string; owner_id: string; expires_at: string }>(
      'SELECT lock_key, owner_id, expires_at FROM public.automation_scheduler_locks WHERE lock_key = $1 LIMIT 1',
      [lockKey],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      lockKey: String(row.lock_key),
      ownerId: String(row.owner_id),
      expiresAt: toIsoString(row.expires_at),
    };
  }

  async setSchedulerRecord(lockKey: string, ownerId: string, expiresAtIso: string): Promise<void> {
    await this.ensureReady();
    await this.pool.query(
      `INSERT INTO public.automation_scheduler_locks (lock_key, owner_id, expires_at, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (lock_key) DO UPDATE SET
         owner_id = EXCLUDED.owner_id,
         expires_at = EXCLUDED.expires_at,
         updated_at = EXCLUDED.updated_at`,
      [lockKey, ownerId, expiresAtIso, new Date().toISOString()],
    );
  }

  async deleteSchedulerRecord(lockKey: string): Promise<void> {
    await this.ensureReady();
    await this.pool.query('DELETE FROM public.automation_scheduler_locks WHERE lock_key = $1', [
      lockKey,
    ]);
  }

  async listSchedulerRecordsByPrefix(
    prefix: string,
  ): Promise<Array<{ lockKey: string; ownerId: string; expiresAt: string }>> {
    await this.ensureReady();
    const res = await this.pool.query<{ lock_key: string; owner_id: string; expires_at: string }>(
      'SELECT lock_key, owner_id, expires_at FROM public.automation_scheduler_locks WHERE lock_key LIKE $1',
      [`${prefix}%`],
    );
    return res.rows.map((row) => ({
      lockKey: String(row.lock_key),
      ownerId: String(row.owner_id),
      expiresAt: toIsoString(row.expires_at),
    }));
  }

  // ---- Multi-Resume Variants ----

  async listResumeVariants(userId: string): Promise<ResumeVariant[]> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT id, user_id, label, target_role, skills, filename, mime_type, size_bytes, is_default, created_at FROM public.resume_variants WHERE user_id = $1 ORDER BY created_at DESC',
      [userId],
    );
    return res.rows.map((r) => mapResumeVariantRow(r));
  }

  async createResumeVariant(
    userId: string,
    input: {
      label: string;
      targetRole: string;
      skills: string[];
      filename: string;
      mimeType: string;
      buffer: Buffer;
      isDefault?: boolean;
    },
  ): Promise<ResumeVariant> {
    await this.ensureReady();
    if (input.isDefault) {
      await this.pool.query('UPDATE public.resume_variants SET is_default = false WHERE user_id = $1', [userId]);
    }
    const res = await this.pool.query(
      `INSERT INTO public.resume_variants (
        id, user_id, label, target_role, skills, filename, mime_type, size_bytes, file_data, is_default, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      RETURNING id, user_id, label, target_role, skills, filename, mime_type, size_bytes, is_default, created_at`,
      [
        crypto.randomUUID(),
        userId,
        input.label,
        input.targetRole,
        normalizeStringArray(input.skills),
        input.filename,
        input.mimeType,
        input.buffer.length,
        input.buffer,
        Boolean(input.isDefault),
        new Date().toISOString(),
      ],
    );
    return mapResumeVariantRow(res.rows[0]);
  }

  async readResumeVariantBuffer(
    userId: string,
    variantId: string,
  ): Promise<{ filename: string; mimeType: string; buffer: Buffer } | null> {
    await this.ensureReady();
    const res = await this.pool.query<{ filename: string; mime_type: string; file_data: Buffer }>(
      'SELECT filename, mime_type, file_data FROM public.resume_variants WHERE user_id = $1 AND id = $2 LIMIT 1',
      [userId, variantId],
    );
    if (!res.rows[0]?.file_data) return null;
    return {
      filename: String(res.rows[0].filename),
      mimeType: String(res.rows[0].mime_type || 'application/octet-stream'),
      buffer: Buffer.isBuffer(res.rows[0].file_data)
        ? res.rows[0].file_data
        : Buffer.from(res.rows[0].file_data),
    };
  }

  async deleteResumeVariant(userId: string, variantId: string): Promise<boolean> {
    await this.ensureReady();
    const res = await this.pool.query(
      'DELETE FROM public.resume_variants WHERE user_id = $1 AND id = $2',
      [userId, variantId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  // ---- Candidate Projects (Dynamic Proof Picker) ----

  async listCandidateProjects(userId: string): Promise<CandidateProject[]> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.candidate_projects WHERE user_id = $1 ORDER BY created_at DESC',
      [userId],
    );
    return res.rows.map((r) => mapCandidateProjectRow(r));
  }

  async createCandidateProject(
    userId: string,
    input: { name: string; url: string; description: string; tags: string[] },
  ): Promise<CandidateProject> {
    await this.ensureReady();
    const res = await this.pool.query(
      `INSERT INTO public.candidate_projects (id, user_id, name, url, description, tags, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        crypto.randomUUID(),
        userId,
        input.name,
        input.url,
        input.description,
        normalizeStringArray(input.tags),
        new Date().toISOString(),
      ],
    );
    return mapCandidateProjectRow(res.rows[0]);
  }

  async deleteCandidateProject(userId: string, id: string): Promise<boolean> {
    await this.ensureReady();
    const res = await this.pool.query(
      'DELETE FROM public.candidate_projects WHERE user_id = $1 AND id = $2',
      [userId, id],
    );
    return (res.rowCount ?? 0) > 0;
  }

  // ---- LinkedIn Connections (Referral-First Checker) ----

  async listLinkedInConnections(userId: string): Promise<LinkedInConnection[]> {
    await this.ensureReady();
    const res = await this.pool.query(
      'SELECT * FROM public.linkedin_connections WHERE user_id = $1 ORDER BY created_at DESC LIMIT 2000',
      [userId],
    );
    return res.rows.map((r) => mapLinkedInConnectionRow(r));
  }

  async replaceLinkedInConnections(
    userId: string,
    connections: Array<Omit<LinkedInConnection, 'id' | 'userId' | 'createdAt'>>,
  ): Promise<number> {
    await this.ensureReady();
    await this.pool.query('DELETE FROM public.linkedin_connections WHERE user_id = $1', [userId]);
    const now = new Date().toISOString();
    let count = 0;
    for (const c of connections.slice(0, 2000)) {
      await this.pool.query(
        `INSERT INTO public.linkedin_connections (
          id, user_id, full_name, company, company_normalized, position, email, profile_url, connected_on, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          crypto.randomUUID(),
          userId,
          c.fullName,
          c.company,
          c.companyNormalized,
          c.position,
          c.email,
          c.profileUrl,
          c.connectedOn,
          now,
        ],
      );
      count++;
    }
    return count;
  }

  // ---- Call Recall Snapshots ----

  async listCallRecallSnapshots(userId: string, query = ''): Promise<CallRecallSnapshot[]> {
    await this.ensureReady();
    const q = query.trim().toLowerCase();
    const res = await this.pool.query(
      'SELECT * FROM public.call_recall_snapshots WHERE user_id = $1 ORDER BY applied_at DESC LIMIT 200',
      [userId],
    );
    const all = res.rows.map((r) => mapCallRecallSnapshotRow(r));
    if (!q) return all;
    return all.filter((s) =>
      `${s.company} ${s.role} ${s.recruiterEmail} ${s.contactPhone} ${s.location}`
        .toLowerCase()
        .includes(q),
    );
  }

  async createCallRecallSnapshot(
    userId: string,
    snap: Omit<CallRecallSnapshot, 'id' | 'userId'>,
  ): Promise<CallRecallSnapshot> {
    await this.ensureReady();
    const res = await this.pool.query(
      `INSERT INTO public.call_recall_snapshots (
        id, user_id, outreach_item_id, company, role, location, salary_text,
        recruiter_email, contact_phone, source_url, resume_used, email_subject,
        email_body, jd_snapshot, applied_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [
        crypto.randomUUID(),
        userId,
        snap.outreachItemId,
        snap.company,
        snap.role,
        snap.location,
        snap.salaryText,
        snap.recruiterEmail,
        snap.contactPhone,
        snap.sourceUrl,
        snap.resumeUsed,
        snap.emailSubject,
        snap.emailBody,
        snap.jdSnapshot,
        snap.appliedAt,
      ],
    );
    return mapCallRecallSnapshotRow(res.rows[0]);
  }
}
