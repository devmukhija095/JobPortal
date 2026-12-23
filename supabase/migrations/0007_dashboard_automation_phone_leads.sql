-- Dashboard, background 4AM-7AM automation scheduler config, phone-only hiring leads, and daily run reports

alter table public.email_outreach_settings
  add column if not exists automation_enabled boolean not null default false,
  add column if not exists automation_timezone text not null default 'Asia/Kolkata',
  add column if not exists scan_start_hour integer not null default 4,
  add column if not exists scan_end_hour integer not null default 7,
  add column if not exists automation_platforms text[] not null default '{linkedin}',
  add column if not exists automation_keywords text[] not null default '{}',
  add column if not exists automation_max_scrolls integer not null default 3,
  add column if not exists last_scan_date text not null default '',
  add column if not exists last_apply_date text not null default '',
  add column if not exists automation_phase text not null default 'idle',
  add column if not exists automation_status_message text not null default '';

alter table public.email_outreach_items
  add column if not exists location text not null default '',
  add column if not exists contact_phone text not null default '';

create table if not exists public.phone_outreach_leads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null default 'linkedin',
  source_type text not null default 'paste',
  source_url text not null default '',
  source_snippet text not null default '',
  phone_number text not null,
  normalized_phone text not null,
  contact_name text not null default '',
  company text not null default '',
  role text not null default '',
  location text not null default '',
  status text not null default 'new',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists phone_outreach_leads_user_phone_idx
  on public.phone_outreach_leads (user_id, normalized_phone);

alter table public.phone_outreach_leads enable row level security;

create policy "Users manage own phone outreach leads"
  on public.phone_outreach_leads
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.automation_run_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  run_date text not null,
  trigger_type text not null default 'scheduled',
  phase text not null default 'completed',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  scan_keywords text[] not null default '{}',
  platforms_scanned text[] not null default '{}',
  emails_found integer not null default 0,
  drafts_added integer not null default 0,
  phone_leads_saved integer not null default 0,
  duplicates_skipped integer not null default 0,
  applied_count integer not null default 0,
  failed_count integer not null default 0,
  skipped_count integer not null default 0,
  daily_cap_hit boolean not null default false,
  applied_companies jsonb not null default '[]'::jsonb,
  not_applied_items jsonb not null default '[]'::jsonb,
  gate_notes jsonb not null default '[]'::jsonb,
  summary text not null default ''
);

alter table public.automation_run_reports enable row level security;

create policy "Users manage own automation run reports"
  on public.automation_run_reports
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
