-- Minute-precision scheduling for daily scan and preferred send windows.
-- Backwards compatible: defaults to :00 for all existing rows.

ALTER TABLE public.email_outreach_settings
  ADD COLUMN IF NOT EXISTS scan_start_minute integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS scan_end_minute integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS send_window_start_minute integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS send_window_end_minute integer NOT NULL DEFAULT 0;
