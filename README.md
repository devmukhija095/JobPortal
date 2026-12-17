# JobPortal

Full-stack job application workspace with **Supabase Auth + PostgreSQL** (and automatic Local Dev fallback), **Candidate Profile & Resume management**, **14 Genuine Job, Recruiter Outreach & Company ATS Platforms**, and a **Visible Playwright Assistant** that pre-fills applications and pauses cleanly whenever a CAPTCHA or portal login appears.

## Supported Genuine Platforms

- **Direct Recruiter & Employee Outreach:** LinkedIn (`linkedin.com`), YC Work at a Startup (`workatastartup.com`), Instahyre (`instahyre.com`), Wellfound (`wellfound.com`), Cutshort (`cutshort.io`), Weekday (`weekday.works`), Internshala (`internshala.com`)
- **Verified Job Portals:** Naukri (`naukri.com`), Indeed (`in.indeed.com`), IIMJobs (`iimjobs.com`), Foundit (`foundit.in`), Hirist (`hirist.tech`), Glassdoor (`glassdoor.co.in`)
- **Direct Company Career ATS:** Company Career ATS (`boards.greenhouse.io`, `jobs.lever.co`, `jobs.ashbyhq.com`, `myworkdayjobs.com`)

## Workflow

1. **Login / Sign Up** — Sign in with email & password (Supabase Auth when configured, or Local Dev Mode out of the box).
2. **Profile & Resume** — Save contact details, experience, skills, target roles, and upload your resume (`.pdf`, `.doc`, `.docx`, `.txt`).
3. **Select Platform** — Choose from 14 verified platforms (**LinkedIn**, **YC Work at a Startup**, **Instahyre**, **Wellfound**, **Cutshort**, **Weekday**, **Internshala**, **Naukri**, **Indeed**, **IIMJobs**, **Foundit**, **Hirist**, **Glassdoor**, **Company Career ATS**), optionally open the portal login window to save browser cookies, and enter the platform workspace.
4. **Queue & Apply** — Search visible openings, add job URLs, or import CSV rows, then launch the visible browser runner. Whenever a CAPTCHA, login/OTP gate, or pre-submit review pause appears, the runner stops and waits for you to complete it manually in the browser.

## Supabase Setup (Optional for Local Dev, Required for Cloud Persistence)

1. Create a Supabase project and run [0001_initial_schema.sql](supabase/migrations/0001_initial_schema.sql) (or [0003_compulsory_platforms.sql](supabase/migrations/0003_compulsory_platforms.sql) if upgrading an existing database) inside the Supabase SQL Editor.
2. Copy `.env.example` to `.env` (already initialized for local dev) and set:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (optional)
   - `DATABASE_URL` (optional)

When `SUPABASE_URL` and `SUPABASE_ANON_KEY` are empty, the backend runs in **Local Dev Mode** using `apps/api/.local-data/`.

## Running Locally

```powershell
npm install
npm run dev
```

- Web UI: `http://localhost:5173`
- API Server: `http://localhost:4000`

## Verification

```powershell
npm run typecheck
npm run build
npm run test
```
