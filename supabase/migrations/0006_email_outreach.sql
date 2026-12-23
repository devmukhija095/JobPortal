-- Email outreach SMTP settings and recipient draft/send queue
create table if not exists public.email_outreach_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  smtp_host text not null default '',
  smtp_port integer not null default 465,
  smtp_secure boolean not null default true,
  smtp_user text not null default '',
  encrypted_smtp_pass text not null default '',
  from_name text not null default '',
  from_email text not null default '',
  template_subject text not null default '',
  template_body text not null default '',
  send_mode text not null default 'review',
  daily_limit integer not null default 20,
  min_delay_seconds integer not null default 15,
  use_llm_personalize boolean not null default true,
  attach_resume boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.email_outreach_settings enable row level security;

create policy "Users manage own email outreach settings"
  on public.email_outreach_settings
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.email_outreach_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null default 'linkedin',
  source_type text not null default 'paste',
  source_url text not null default '',
  source_snippet text not null default '',
  recipient_email text not null,
  recipient_name text not null default '',
  company text not null default '',
  role text not null default '',
  subject text not null default '',
  body text not null default '',
  status text not null default 'draft',
  used_llm boolean not null default false,
  attached_resume_name text not null default '',
  error_message text not null default '',
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists email_outreach_items_user_email_idx
  on public.email_outreach_items (user_id, lower(recipient_email));

alter table public.email_outreach_items enable row level security;

create policy "Users manage own email outreach items"
  on public.email_outreach_items
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
