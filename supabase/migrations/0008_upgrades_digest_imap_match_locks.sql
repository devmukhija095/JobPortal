-- Upgrades: morning digest email alerts, IMAP reply/bounce tracking, job match scoring, and distributed scheduler lease locks

alter table public.email_outreach_settings
  add column if not exists digest_email_enabled boolean not null default false,
  add column if not exists digest_recipient_email text not null default '',
  add column if not exists imap_sync_enabled boolean not null default false,
  add column if not exists imap_host text not null default '',
  add column if not exists imap_port integer not null default 993,
  add column if not exists imap_secure boolean not null default true,
  add column if not exists last_imap_sync_at timestamptz,
  add column if not exists min_match_score integer not null default 0;

alter table public.email_outreach_items
  add column if not exists message_id text not null default '',
  add column if not exists reply_status text not null default 'none',
  add column if not exists reply_snippet text not null default '',
  add column if not exists replied_at timestamptz,
  add column if not exists match_score integer not null default 0,
  add column if not exists match_reasons text[] not null default '{}';

create index if not exists email_outreach_items_user_reply_idx
  on public.email_outreach_items (user_id, reply_status);

create table if not exists public.automation_scheduler_locks (
  lock_key text primary key,
  owner_id text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.automation_scheduler_locks enable row level security;
