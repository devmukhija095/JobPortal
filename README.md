# JobPortal (ApplyPilot)

Full-stack job application workspace built with **React 19 + Vite 6 + Tailwind v4** (`apps/web`), **Fastify 5 + Playwright** (`apps/api`), **Supabase / PostgreSQL / Local Dev** persistence, **14 verified job & ATS platforms**, and a **Set-of-Marks Vision ReAct Browser Agent** that pre-fills applications and pauses cleanly whenever a CAPTCHA, login/OTP gate, or review checkpoint appears.

For architecture details, routes, invariants, and coding-agent instructions, see **[AGENTS.md](./AGENTS.md)**.

## Supported Platforms (14)

- **Direct Recruiter & Startup Outreach:** LinkedIn (`linkedin.com`), YC Work at a Startup (`workatastartup.com`), Instahyre (`instahyre.com`), Wellfound (`wellfound.com`), Cutshort (`cutshort.io`), Weekday (`weekday.works`), Internshala (`internshala.com`)
- **Job Portals:** Naukri (`naukri.com`), Indeed (`in.indeed.com`), IIMJobs (`iimjobs.com`), Foundit (`foundit.in`), Hirist (`hirist.tech`), Glassdoor (`glassdoor.co.in`)
- **Direct Company Career ATS:** Company Career ATS (`boards.greenhouse.io`, `jobs.lever.co`, `jobs.ashbyhq.com`, `myworkdayjobs.com`)

## Workflow & Routes

1. **Login / Sign Up** (`/login`) — Email & password authentication (Supabase Auth, PostgreSQL, or Local Dev Mode).
2. **Profile & Resume** (`/profile`) — Save contact details, work history, education, links, skills, target roles, and upload your resume (`.pdf`, `.doc`, `.docx`, `.txt`) with automatic parsing (`pdf-parse`, `mammoth`, optional BYOK LLM fallback).
3. **Select Platform** (`/platforms`) — Pick any of the 14 platforms, optionally sync/save browser login cookies, and launch its workspace.
4. **Agent Studio** (`/platform/:platform`) — Interactive live browser cockpit over WebSocket (`/api/agent/:platform/ws`) with Set-of-Marks Vision ReAct loop, ATS playbooks, honeypot guards, and BYOK provider configuration (`builtin`, `claude`, `antigravity`, `cursor`, `openai`, `custom`).
5. **Queue & Runner** (`/platform/:platform/queue`) — Search openings, add job URLs, or import CSV rows, then run the Playwright assistant with human-in-the-loop pauses (`waiting_captcha`, `waiting_login`, `waiting_review`).
6. **Email Outreach** (`/outreach`) — Connect your email via **SMTP + App Password** (`nodemailer`: Gmail, Outlook/365, Zoho, Yahoo, or Custom SMTP), save a sample message template, extract hiring emails from **LinkedIn posts**, any **open Studio page**, **pasted posts**, or **CSV**, personalize drafts (template + optional BYOK AI), attach your profile resume, and send with **review-before-send** or **capped auto-send** plus duplicate-recipient protection. Posts containing only a phone/WhatsApp number are captured automatically as phone-only leads.
7. **Dashboard & Daily Automation** (`/dashboard`) — View date-wise application counts (email + portal) in a stacked chart, click any date to inspect full details (company, email, role, location, phone, match score, reply/bounce status, resume attached, message body, source link, status), toggle the optional **background daily scheduler** (default **OFF**; scans during your configured window, e.g. **4:00 AM–7:00 AM IST**, then auto-applies after **7:00 AM** even while signed out of the UI using DB-backed lease locks across replicas), enable **Morning Email Digest & Gate Alerts**, set a **Min Match Score** filter, sync **IMAP Replies & Bounces** read-only, inspect **Daily Run Reports** (applied vs. not-applied companies & gate notices), and manage **Phone-Only Leads** (Copy, Call, WhatsApp, notes, status).

## Storage Modes

`DataStoreService` chooses its backend automatically in this order:

1. **Supabase** — when `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set.
2. **PostgreSQL** — when `DATABASE_URL` is set (Railway PostgreSQL / Neon / Postgres). Tables are auto-created on startup.
3. **Local Dev Mode** — file-based storage in `LOCAL_DATA_DIR`, `RAILWAY_VOLUME_MOUNT_PATH`, or `apps/api/.local-data/`.

SQL migrations for Supabase/PostgreSQL live in `supabase/migrations/`:
- `0001_initial_schema.sql`
- `0002_all_genuine_platforms.sql`
- `0003_compulsory_platforms.sql`
- `0004_extended_profile_fields.sql`
- `0005_agent_and_sessions.sql`
- `0006_email_outreach.sql`
- `0007_dashboard_automation_phone_leads.sql`
- `0008_upgrades_digest_imap_match_locks.sql`
- `0009_power_automation_suite.sql`

## Power Automation Suite (Backend & Companion Extension)

- **Auto-Follow-Up Sequences** (`POST /api/outreach/follow-ups/run`): replies in the **same email thread** (`In-Reply-To`/`References`) for unanswered sent emails.
- **CAPTCHA-Free Discovery** (`/api/discovery/*`): public **Greenhouse / Lever / Ashby** ATS boards, **HN Who is Hiring / Arbeitnow / Remotive / RemoteOK** feeds, SSRF-safe company domain public hiring email finder, ghost-job/dead-link checker, and read-only **IMAP job-alert email parser**.
- **Smarter, Safer Outreach**: pre-flight DNS/MX + domain typo catcher (`/api/outreach/verify-email`), warm-up daily cap ramp, preferred send window, salary band guardrail (INR LPA / USD), multi-resume auto-picker (`/api/resumes`), dynamic project/GitHub proof picker (`/api/projects`), and zero-dep **PDF cover letter** generator (`/api/outreach/items/:id/cover-letter`).
- **Reply Intelligence & Alerts**: classifies replies (`interview_invite`, `assessment`, `question`, `rejection`, `ooo`, `bounced`), generates suggested reply drafts, pushes instant **Telegram / webhook / email** alerts (`/api/alerts/test`), and enriches phone leads with 1-click **WhatsApp (`wa.me`)** links.
- **Universal Q&A & Weekly Analytics**: generates tailored Q&A memory + project pitches (`/api/qa/generate`) and response-rate breakdowns with optimization tips (`/api/analytics/weekly`).
- **Post-Apply & Interview Autopilot**: auto-saved **Call Recall** snapshots (`/api/recall`), `.ics` calendar invites & 1-page prep sheets (`/api/interviews/:id/{calendar.ics,prep}`), LinkedIn `Connections.csv` referral matcher (`/api/referrals/*`), and a 5-minute **Daily Action Sheet** (`/api/action-sheet`).
- **Chrome Companion Extension** (`apps/extension/`): unpacked MV3 popup for 1-click active-tab cookie sync and sending hiring posts straight to ApplyPilot.

## Prerequisites

- **Node.js `>= 20.19.0`**
- **Playwright Chromium** (for local browser automation): `npx playwright install chromium`

## Running Locally

```powershell
Copy-Item .env.example .env
npm install
npx playwright install chromium
npm run dev
```

- Web UI: `http://localhost:5173`
- API Server: `http://localhost:4000`
- Health Check: `http://localhost:4000/api/health`

## Deployment (Docker / Railway)

The repo includes a `Dockerfile` (Node 22 + Playwright Chromium, serving the built `apps/web/dist` bundle from Fastify on `PORT=4000`) and `railway.json` (healthcheck `/api/health`). Set a strong `LOCAL_AUTH_SECRET` in production because it also derives the AES-256-GCM key used to encrypt stored BYOK LLM API keys.

## Verification

```powershell
npm run typecheck
npm run build
npm run test
```

## AI Coding Agent Harness

- **[AGENTS.md](./AGENTS.md)** is the canonical context file (imported by **`CLAUDE.md`** for Claude Code and read natively by Antigravity and Cursor).
- **`.agents/`** contains a trimmed ECC (`ecc-universal`) rules, skills, agents, and workflows setup tailored to TypeScript, React, Node, PostgreSQL, and Playwright.
