-- Upgrade existing Supabase/PostgreSQL databases to 20 genuine job platforms.
-- Adds simplyhired, shine, timesjobs, dice, builtin, and ziprecruiter.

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
      'simplyhired',
      'shine',
      'timesjobs',
      'dice',
      'builtin',
      'ziprecruiter',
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
      'simplyhired',
      'shine',
      'timesjobs',
      'dice',
      'builtin',
      'ziprecruiter',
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
      'simplyhired',
      'shine',
      'timesjobs',
      'dice',
      'builtin',
      'ziprecruiter',
      'iimjobs',
      'internshala',
      'foundit',
      'hirist',
      'glassdoor',
      'company_ats'
    )
  );
