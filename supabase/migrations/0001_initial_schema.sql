-- JobPortal Supabase / PostgreSQL Schema
-- Run this migration in your Supabase SQL Editor to set up tables, RLS policies, and resume storage.

create extension if not exists "pgcrypto";

-- 1. Candidate Profiles
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  phone text not null default '',
  location text not null default '',
  headline text not null default '',
  years_experience numeric(4,1) not null default 0,
  skills text[] not null default '{}',
  current_ctc text not null default '',
  expected_ctc text not null default '',
  notice_period text not null default '',
  linkedin_url text not null default '',
  portfolio_url text not null default '',
  summary text not null default '',
  preferred_roles text[] not null default '{}',
  preferred_locations text[] not null default '{}',
  resume_path text not null default '',
  resume_filename text not null default '',
  resume_mime text not null default '',
  resume_size integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users manage own profile"
  on public.profiles
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 2. Platform Selections & Portal Session Metadata
create table if not exists public.platform_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (
    platform in (
      'linkedin',
      'workatastartup',
      'instahyre',
      'wellfound',
      'cutshort',
      'weekday',
      'naukri',
      'indeed',
      'iimjobs',
      'internshala',
      'foundit',
      'hirist',
      'glassdoor',
      'company_ats'
    )
  ),
  is_selected boolean not null default false,
  session_saved boolean not null default false,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, platform)
);

alter table public.platform_connections enable row level security;

create policy "Users manage own platform connections"
  on public.platform_connections
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3. Job Openings & Application Status
create table if not exists public.job_openings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (
    platform in (
      'linkedin',
      'workatastartup',
      'instahyre',
      'wellfound',
      'cutshort',
      'weekday',
      'naukri',
      'indeed',
      'iimjobs',
      'internshala',
      'foundit',
      'hirist',
      'glassdoor',
      'company_ats'
    )
  ),
  title text not null,
  company text not null default '',
  location text not null default '',
  salary text not null default '',
  recruiter_contact text not null default '',
  job_url text not null,
  external_id text not null default '',
  description text not null default '',
  status text not null default 'queued' check (
    status in (
      'saved',
      'queued',
      'applying',
      'waiting_captcha',
      'waiting_login',
      'waiting_review',
      'applied',
      'skipped',
      'failed'
    )
  ),
  notes text not null default '',
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_job_openings_user_platform
  on public.job_openings (user_id, platform, status);

alter table public.job_openings enable row level security;

create policy "Users manage own job openings"
  on public.job_openings
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. Batch Apply Runs & Event Logs
create table if not exists public.apply_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (
    platform in (
      'linkedin',
      'workatastartup',
      'instahyre',
      'wellfound',
      'cutshort',
      'weekday',
      'naukri',
      'indeed',
      'iimjobs',
      'internshala',
      'foundit',
      'hirist',
      'glassdoor',
      'company_ats'
    )
  ),
  status text not null default 'idle' check (
    status in ('idle', 'running', 'waiting_captcha', 'waiting_login', 'waiting_review', 'completed', 'stopped', 'error')
  ),
  total_jobs integer not null default 0,
  completed_jobs integer not null default 0,
  applied_count integer not null default 0,
  captcha_paused_count integer not null default 0,
  current_job_id uuid references public.job_openings(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

alter table public.apply_runs enable row level security;

create policy "Users manage own apply runs"
  on public.apply_runs
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.apply_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.apply_runs(id) on delete cascade,
  job_id uuid references public.job_openings(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  level text not null default 'info' check (level in ('info', 'warn', 'error', 'success')),
  event_type text not null,
  message text not null,
  created_at timestamptz not null default now()
);

alter table public.apply_events enable row level security;

create policy "Users view own apply events"
  on public.apply_events
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 5. Storage Bucket for Candidate Resumes
insert into storage.buckets (id, name, public)
values ('resumes', 'resumes', false)
on conflict (id) do nothing;

create policy "Users manage own resume files"
  on storage.objects
  for all
  using (bucket_id = 'resumes' and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'resumes' and auth.uid()::text = (storage.foldername(name))[1]);
