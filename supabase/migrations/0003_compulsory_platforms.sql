-- Upgrade existing Supabase/PostgreSQL databases to all 14 genuine platforms
-- Adds workatastartup, weekday, iimjobs, internshala, and company_ats.

alter table public.platform_connections
  drop constraint if exists platform_connections_platform_check;
alter table public.platform_connections
  add constraint platform_connections_platform_check
  check (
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
  );

alter table public.job_openings
  drop constraint if exists job_openings_platform_check;
alter table public.job_openings
  add constraint job_openings_platform_check
  check (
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
  );

alter table public.apply_runs
  drop constraint if exists apply_runs_platform_check;
alter table public.apply_runs
  add constraint apply_runs_platform_check
  check (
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
  );
