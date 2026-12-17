-- Agent provider configs, trained Q&A instincts, and portal browser session states
create table if not exists public.portal_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null,
  storage_state jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, platform)
);

alter table public.portal_sessions enable row level security;

create policy "Users manage own portal sessions"
  on public.portal_sessions
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.agent_configs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  provider text not null default 'builtin',
  model text not null default '',
  base_url text not null default '',
  encrypted_api_key text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.agent_configs enable row level security;

create policy "Users manage own agent config"
  on public.agent_configs
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.trained_answers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_pattern text not null,
  answer text not null,
  category text not null default 'custom',
  match_mode text not null default 'contains',
  platform_scope text not null default 'global',
  confidence double precision not null default 0.7,
  hit_count integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (user_id, question_pattern, platform_scope)
);

alter table public.trained_answers enable row level security;

create policy "Users manage own trained answers"
  on public.trained_answers
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
