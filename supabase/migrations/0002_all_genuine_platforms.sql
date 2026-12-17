-- Upgrade existing Supabase/PostgreSQL databases from 0001_initial_schema.sql
-- Adds genuine recruiter/outreach platforms and optional recruiter_contact column.

alter table public.platform_connections
  drop constraint if exists platform_connections_platform_check;
alter table public.platform_connections
  add constraint platform_connections_platform_check
  check (platform in ('linkedin', 'instahyre', 'wellfound', 'cutshort', 'naukri', 'indeed', 'foundit', 'hirist', 'glassdoor'));

alter table public.job_openings
  drop constraint if exists job_openings_platform_check;
alter table public.job_openings
  add constraint job_openings_platform_check
  check (platform in ('linkedin', 'instahyre', 'wellfound', 'cutshort', 'naukri', 'indeed', 'foundit', 'hirist', 'glassdoor'));

alter table public.job_openings
  add column if not exists recruiter_contact text not null default '';

alter table public.apply_runs
  drop constraint if exists apply_runs_platform_check;
alter table public.apply_runs
  add constraint apply_runs_platform_check
  check (platform in ('linkedin', 'instahyre', 'wellfound', 'cutshort', 'naukri', 'indeed', 'foundit', 'hirist', 'glassdoor'));
