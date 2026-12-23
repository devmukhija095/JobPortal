-- Power Automation Suite: follow-ups, multi-resume, projects, referrals, call recall, ATS/feed discovery, warm-up/salary guardrails, Telegram/webhook alerts, reply intelligence

alter table public.email_outreach_settings
  add column if not exists follow_up_enabled boolean not null default false,
  add column if not exists follow_up_days integer not null default 4,
  add column if not exists max_follow_ups integer not null default 1,
  add column if not exists follow_up_template text not null default '',
  add column if not exists warmup_enabled boolean not null default false,
  add column if not exists warmup_start_cap integer not null default 5,
  add column if not exists warmup_step_per_day integer not null default 3,
  add column if not exists send_window_enabled boolean not null default false,
  add column if not exists send_window_start_hour integer not null default 9,
  add column if not exists send_window_end_hour integer not null default 12,
  add column if not exists preflight_mx_enabled boolean not null default true,
  add column if not exists auto_attach_cover_letter boolean not null default false,
  add column if not exists auto_pick_resume boolean not null default true,
  add column if not exists min_expected_inr_lpa integer not null default 0,
  add column if not exists min_expected_usd_annual integer not null default 0,
  add column if not exists max_job_age_days integer not null default 30,
  add column if not exists ats_board_targets text[] not null default '{}',
  add column if not exists public_feeds_enabled text[] not null default '{}',
  add column if not exists job_alert_imap_enabled boolean not null default false,
  add column if not exists encrypted_telegram_bot_token text not null default '',
  add column if not exists telegram_chat_id text not null default '',
  add column if not exists alert_webhook_url text not null default '';

alter table public.email_outreach_items
  add column if not exists reply_category text not null default 'none',
  add column if not exists suggested_reply text not null default '',
  add column if not exists meeting_url text not null default '',
  add column if not exists interview_at timestamptz,
  add column if not exists follow_up_count integer not null default 0,
  add column if not exists last_follow_up_at timestamptz,
  add column if not exists resume_variant_id text not null default '',
  add column if not exists cover_letter_attached boolean not null default false;

create table if not exists public.resume_variants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  target_role text not null default '',
  skills text[] not null default '{}',
  filename text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes integer not null default 0,
  file_data bytea,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.resume_variants enable row level security;
create policy "Users manage own resume variants"
  on public.resume_variants for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.candidate_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  url text not null,
  description text not null default '',
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.candidate_projects enable row level security;
create policy "Users manage own projects"
  on public.candidate_projects for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.linkedin_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  full_name text not null,
  company text not null,
  company_normalized text not null,
  position text not null default '',
  email text not null default '',
  profile_url text not null default '',
  connected_on text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists linkedin_connections_user_comp_idx
  on public.linkedin_connections (user_id, company_normalized);

alter table public.linkedin_connections enable row level security;
create policy "Users manage own linkedin connections"
  on public.linkedin_connections for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.call_recall_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  outreach_item_id text not null default '',
  company text not null default '',
  role text not null default '',
  location text not null default '',
  salary_text text not null default '',
  recruiter_email text not null default '',
  contact_phone text not null default '',
  source_url text not null default '',
  resume_used text not null default '',
  email_subject text not null default '',
  email_body text not null default '',
  jd_snapshot text not null default '',
  applied_at timestamptz not null default now()
);

create index if not exists call_recall_user_applied_idx
  on public.call_recall_snapshots (user_id, applied_at desc);

alter table public.call_recall_snapshots enable row level security;
create policy "Users manage own call recall snapshots"
  on public.call_recall_snapshots for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
