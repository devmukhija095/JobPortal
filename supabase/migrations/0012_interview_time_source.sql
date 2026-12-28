-- Remembers who set the interview time: read from the reply ('auto', or 'auto_unsure' when it needs a check)
-- or typed by the person ('user'). A typed time is never changed by the app.
ALTER TABLE public.email_outreach_items
  ADD COLUMN IF NOT EXISTS interview_source text NOT NULL DEFAULT '';
