-- Allow needs_confirmation status when a submit was clicked without verified confirmation proof on page.
DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'job_openings'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.job_openings DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.job_openings
  ADD CONSTRAINT job_openings_status_check CHECK (
    status IN (
      'saved',
      'queued',
      'applying',
      'waiting_captcha',
      'waiting_login',
      'waiting_review',
      'needs_confirmation',
      'applied',
      'skipped',
      'failed'
    )
  );
