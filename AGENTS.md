# AGENTS.md

Canonical project instructions for coding agents (Antigravity, Cursor, Claude Code). `CLAUDE.md` imports this file.

## 1. Project Overview

**JobPortal (ApplyPilot)** is a full-stack npm workspaces monorepo (`Node >= 20.19.0`) for job search, resume parsing, portal session management, and human-in-the-loop automated job applications across 14 verified platforms.

- **Web (`apps/web`, `@jobportal/web`)**: React 19, Vite 6, TypeScript, Tailwind CSS v4, `react-router-dom` v7, `motion`, `lucide-react`.
- **API (`apps/api`, `@jobportal/api`)**: Fastify 5, TypeScript (ESM), Zod, Playwright, `nodemailer`, `pg`, `@supabase/supabase-js`, `@fastify/websocket`, `@fastify/multipart`, `@fastify/static`, `pdf-parse`, `mammoth`.
- **Database (`supabase/migrations/`)**: 9 SQL migrations (`0001_initial_schema.sql` through `0009_power_automation_suite.sql`). PostgreSQL mode also auto-creates/updates schema on startup via `postgres-store.service.ts`.
- **Companion Extension (`apps/extension/`)**: Unpacked MV3 Chrome extension (1-click portal cookie sync + send hiring posts to ApplyPilot; API CORS allows `chrome-extension://` origins).
- **Deploy**: `Dockerfile` (Node 22 + Playwright Chromium, serves built `apps/web/dist` from Fastify on `PORT=4000`) and `railway.json` (healthcheck `/api/health`).

## 2. Repository Map

### Backend (`apps/api/src/`)
- Entry & server: `app.ts` (`buildApp`), `server.ts`, `config/env.ts`, `types.ts`, `middleware/auth.middleware.ts`.
- Routes (`routes/`):
  - `health.routes.ts` — `GET /api/health`
  - `auth.routes.ts` — `POST /api/auth/signup`, `/login`, `GET /api/auth/me`
  - `profile.routes.ts` — `GET/PUT /api/profile`, `POST /api/profile/resume`, `/resume/analyze`, `GET /api/profile/resume/download`
  - `platforms.routes.ts` — `GET /api/platforms`, `POST /api/platforms/:platform/{select,open-login,save-session,search-jobs}`
  - `jobs.routes.ts` — `GET/POST /api/jobs`, `POST /api/jobs/import-csv`, `PATCH/DELETE /api/jobs/:id`
  - `agent.routes.ts` — `GET/PUT /api/agent/config`, `POST /api/agent/config/test`, `GET/POST /api/agent/training`, `DELETE /api/agent/training/:id`, `GET /api/agent/runs` (every run in progress, shown on the queue page), `GET /api/agent/:platform/ws` (WebSocket), `POST/GET/PATCH/DELETE /api/agent/:platform/...`
  - `outreach.routes.ts` — `GET/PUT /api/outreach/settings`, `POST /api/outreach/settings/test`, `GET /api/outreach/items`, `POST /api/outreach/items/{manual,import-text,import-csv}`, `POST /api/outreach/scan`, `POST /api/outreach/items/:id/draft`, `PATCH/DELETE /api/outreach/items/:id`, `POST /api/outreach/send`, `POST /api/outreach/sync-replies`, `POST /api/outreach/digest/test`, `GET /api/outreach/phone-leads`, `POST /api/outreach/phone-leads/manual`, `PATCH/DELETE /api/outreach/phone-leads/:id`
  - `dashboard.routes.ts` — `GET /api/dashboard/summary` (date-wise email + portal applications, reports, phone leads, automation status), `PUT /api/automation/config`, `POST /api/automation/run`
  - `power.routes.ts` — `POST /api/outreach/follow-ups/run`, `POST /api/outreach/verify-email`, `GET/POST/DELETE /api/resumes` (+ `/:id/download`), `GET/POST/DELETE /api/projects`, `POST /api/outreach/items/:id/cover-letter`, `POST /api/discovery/{ats,feeds,company-emails,check-link,job-alerts}`, `POST /api/qa/generate`, `GET /api/analytics/weekly`, `GET /api/recall`, `GET /api/interviews/:id/{calendar.ics,prep}`, `GET/POST /api/referrals` (+ `/import`, `/match`), `GET /api/action-sheet`, `POST /api/alerts/test`
- Claude agent (`agent/`), used when the provider is `claude_code`, or `claude` with a saved key; all other providers keep the older flow in `browser-agent.service.ts`:
  - `claude-loop.ts` — official `@anthropic-ai/sdk`, streaming tool loop, stop, limits. **The conversation is append-only**: changing or removing earlier messages makes Claude reject its own thinking blocks
  - `claude-code-loop.ts` — the same agent without an API key (provider `claude_code`): starts the user's own, unmodified Claude Code program, signed in by the user, with all its built-in tools off and only ApplyPilot's browser tools (served on a random local port with a token). Never build a Claude sign-in into ApplyPilot and never read its credentials: Anthropic does not allow it
  - `claude-plan-owner.ts` — the plan of a computer belongs to one account and is turned on only from that computer. On the owner's server it needs `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) and `CLAUDE_PLAN_OWNER_EMAIL`; without the email nobody can use it. Never let another user run on it
  - `browser-tools.ts` — the tools Claude can call, on top of a `BrowserHost` (implemented by `createClaudeHost` in `browser-agent.service.ts`)
  - `answer-guard.ts` — refuses guessed facts, passwords/codes, honeypots and consent boxes before anything is typed. Safety rules belong here or in the action runner, never only in the prompt
  - `question-match.ts` — decides which profile detail a form question asks for; unclear questions stay unanswered and go to the user (used by both agents)
  - `prompt.ts` — frozen system prompt and the opening message
- Built-in agent (no API key), used for every provider except `claude` and `claude_code`:
  - `agent/built-in-brain.ts` — fixed rules that turn a chat message into a task (fill the site profile, set one value, save, open a place, answer from the page); what it does not understand it says openly
  - `agent/site-profile.ts` — finds, compares and fills the user's profile on a job site. Nothing is saved before the user says yes; "Continue" is not a yes
- Core services (`services/`):
  - `data-store.service.ts`, `postgres-store.service.ts`, `data-store.helpers.ts`
  - `platform-registry.ts` (14 platform definitions: `linkedin`, `workatastartup`, `instahyre`, `wellfound`, `cutshort`, `weekday`, `naukri`, `indeed`, `iimjobs`, `internshala`, `foundit`, `hirist`, `glassdoor`, `company_ats`)
  - `browser-agent.service.ts` (large monolith — 6,400+ lines; edit surgically)
  - `playwright-runner.service.ts` (portal sign-in windows and queue-page search only; applying is always done by `browser-agent.service.ts`)
  - `job-search.service.ts` (the one job search used by the queue page and the agent: role filter, company names, honest messages)
  - `agent-llm.service.ts` (providers: `builtin`, `claude_code`, `claude`, `antigravity`, `cursor`, `openai`, `custom`)
  - `som-dom-indexer.ts` (Set-of-Marks DOM indexer for Vision ReAct loop)
  - `ats-playbooks.ts` (ATS playbooks + honeypot guards)
  - `captcha-detector.ts`
  - `email-outreach.service.ts` (SMTP presets, `nodemailer` transport, email & phone/location extraction incl. obfuscated `[at]`/`[dot]`, `mailto:`, `tel:`, junk filtering, tailored template drafting, header-injection guard)
  - `match-score.service.ts` (deterministic 0–100 job match scoring + tailored skill ordering)
  - `digest-alert.service.ts` (morning summary & gate-alert email builder/sender using user's SMTP)
  - `imap-sync.service.ts` (read-only `imapflow` reply & bounce sync with `ImapClientFactory` DI)
  - `outreach-runner.ts` (shared lead drafting with match scoring, capped/min-match/duplicate-guarded batch sending saving SMTP `messageId`, and run-report builder)
  - `automation-scheduler.service.ts` (per-account background scheduler enabled by toggle with DB-backed lease locks `automation_scheduler_locks`: scans in `scanStartHour`–`scanEndHour`, auto-applies after `scanEndHour`, sends optional digest/gate alerts, runs optional periodic IMAP reply sync; `buildApp` defaults `enableScheduler: false`, `server.ts` passes `enableScheduler: true`)
  - `resume-parser.service.ts` (an upload fills only empty profile fields; other values come back as `kept` for the user to choose), `resume-facts.ts` (work years, job title, name, company, degree, place)
  - Hiring posts: `scanOutreachEmails` + `outreach-runner.ts` with `checkFit` write no email for jobs that do not fit (`skippedNotFit`) or to people who look for a job themselves
  - Power automation suite services: `email-safety.service.ts` (typo/MX pre-flight, warm-up ramp, send window, salary guardrail), `whatsapp-projects.service.ts` (pre-filled `wa.me` links, dynamic GitHub/project proof picker), `cover-letter-pdf.service.ts` (zero-dep PDF 1.4 cover letters), `reply-intelligence.service.ts` (reply classifier, suggested replies, RFC-5545 `.ics`, 1-page prep sheet), `alert-notifier.service.ts` (Telegram/webhook/email push alerts), `qa-pitch.service.ts` (universal Q&A memory + project pitch), `referral.service.ts` (LinkedIn `Connections.csv` parser + DM drafts), `discovery.service.ts` (SSRF-safe Greenhouse/Lever/Ashby crawlers, HN/Arbeitnow/Remotive/RemoteOK feeds, public hiring email finder, ghost-job link check, job-alert email parser), `analytics.service.ts` (weekly conversion insights + 5-min daily action sheet)
- Tests: `apps/api/src/__tests__/api.test.ts`, `apps/api/src/__tests__/email-outreach.test.ts`, `apps/api/src/__tests__/dashboard-automation.test.ts`, `apps/api/src/__tests__/upgrades.test.ts`, `apps/api/src/__tests__/power-suite.test.ts`, `apps/api/src/__tests__/claude-agent.test.ts`, `own-plan-agent.test.ts` (yes before saving, several sites, plan owner, and the real Claude Code program against a fake server; that last one is skipped when the program is not installed) (fake Claude server + real browser), and the fix-plan tests `step1-question-match`, `step2-forms`, `step4-search`, `step5-fixes`, `step6-real-forms` (forms built like Greenhouse, Lever and Ashby), plus `resume-reading`, `built-in-agent` and `hiring-posts` (Node built-in test runner via `tsx --test`).

### Frontend (`apps/web/src/`)
- Routes (`App.tsx`):
  - `/login` → `LoginPage`
  - `/profile` → `ProfilePage`
  - `/platforms` → `PlatformSelectPage`
  - `/platform/:platform` → `PlatformAgentStudioPage` (`mode="studio"`)
  - `/platform/:platform/queue` → `WorkspacePage` (`mode="queue"`)
  - `/dashboard` → `DashboardPage` (results-first landing page when profile is ready: 3-step setup checklist that auto-hides; tabs via `?tab=`: Overview (default: current-application step ring, 6 stat tiles, 14-day chart, waiting-for-you and coming-up lists), By date rows opening `ApplicationDetailDrawer`, to-do, analytics, phone-only leads, and daily run reports)
  - `/settings` → `SettingsPage` (unified 3-tab settings hub: simple Email Connection with collapsed Advanced SMTP/IMAP, 4 AM Autopilot & alerts, and Sample Message Template)
  - `/outreach` → `EmailOutreachPage` (review/send list beside the open email + focused 1-card-at-a-time Find & Import switcher)
- Shared components (`components/`): `SplashScreen`, `BrandMark`, `AgentConfigModal`, `AgentTrainingModal`, `PlatformBadge`, `StepHeader`, `SetupChecklistBanner`, `ApplicationDetailDrawer`, `GlassIcon`, `RunProgress` (`StepRing`/`StepList`, step logic in `lib/run-steps.ts`).
- Design system: "Daylight" glass theme in `index.css` (`@theme` colour tokens + `.ap-*` classes). Reuse these instead of raw hex colours; minimum text size is 14px.
- Live browser view: pictures arrive as binary WebSocket messages (`encodeBinaryFrame` in `agent.routes.ts`, `lib/live-frame.ts`); `AgentLiveCursor` and `AgentChatMessages` are kept apart so a moving cursor does not redraw the page. Never call `page.screenshot` during page loads in the live path: it can stall the picture stream.
- API client & types: `api/client.ts`, `types.ts`, `lib/motion-tokens.ts`.
- Tests: `apps/web/src/__tests__/client.test.ts`, `apps/web/src/__tests__/smoke.test.ts`.

## 3. Commands

Run from repository root:

```bash
npm install
npx playwright install chromium   # Required locally for Playwright features
npm run dev                       # API (:4000) + Web (:5173)
npm run typecheck                 # Type-checks @jobportal/api and @jobportal/web
npm run build                     # Builds API dist + Web dist
npm run test                      # Runs node:test suites via tsx in both workspaces
npm run check:sites               # Searches every job site once and reports which ones stopped working (real sites, about 1 minute)
```

Single workspace commands: `npm --workspace=@jobportal/api run <script>` or `npm --workspace=@jobportal/web run <script>`.

## 4. Storage Mode Resolution

`DataStoreService.mode` in `apps/api/src/services/data-store.service.ts` resolves in this exact order:

1. **`supabase`** — when both `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set.
2. **`postgres`** — when `DATABASE_URL` is set (or a `pgPool` is injected in tests).
3. **`local`** — file-based fallback in `LOCAL_DATA_DIR` / `RAILWAY_VOLUME_MOUNT_PATH` / `apps/api/.local-data/`.

When changing schema or persistence logic, keep parity across all three modes and update `supabase/migrations/` alongside `SCHEMA_STATEMENTS` in `postgres-store.service.ts`.

## 5. Critical Invariants & Pitfalls

- **Human-in-the-loop pauses:** Never bypass `waiting_captcha`, `waiting_login`, or `waiting_review` states, `captcha-detector.ts`, or honeypot guards (`isHoneypotControl` in `ats-playbooks.ts`).
- **Saving on a job site needs a yes:** `asksBeforeSave` in `browser-agent.service.ts` stops the Claude agent before every save button. A yes counts once and only for exactly the values that were shown.
- **Secrets & BYOK API keys:** `env.LOCAL_AUTH_SECRET` signs local auth tokens **and** derives the AES-256-GCM key (`encryptSecret`/`decryptSecret` in `data-store.helpers.ts`) for users' stored LLM API keys and SMTP App Passwords. Never log API keys, SMTP passwords, auth tokens, cookies, or `storageState` payloads, and always set a strong `LOCAL_AUTH_SECRET` in deployed environments.
- **No machine-local paths or secrets in Git:** Never commit `.env`, `.local-data/`, `*.tsbuildinfo`, `.agents/ecc-install-state.json`, or hardcoded paths like `D:\JobPortal`.
- **Docker native deps:** `Dockerfile` removes `package-lock.json` before `npm install --include=dev` specifically so Linux optional native binaries (`esbuild`, `lightningcss`, Tailwind oxide, canvas) resolve inside Railway containers. Do not change that without testing a Linux Docker build.
- **Headless Pop Out:** Linux containers without `DISPLAY`/`WAYLAND_DISPLAY` cannot open desktop browser windows; check `hasDesktopDisplay()` (`config/env.ts`) and keep `/api/health` `capabilities.externalPopout` accurate.
- **Large files:** `browser-agent.service.ts`, `api.test.ts`, `PlatformAgentStudioPage.tsx`, `data-store.service.ts`, and `ProfilePage.tsx` are large. Read targeted line ranges and search callers before editing.
- **Verification before finishing:** Run `npm run typecheck`, `npm run build`, and `npm run test` after code changes and report clearly if any check was skipped.

## 6. `.agents/` Harness Layout

This repo ships a trimmed **ECC (`ecc-universal`)** setup under `.agents/` (`rules/`, `skills/`, `agents/`, `workflows/`, `plugins/ecc/`).
- Rules in `.agents/rules/` provide general TypeScript, React, testing, security, and web design standards.
- Skills in `.agents/skills/*/SKILL.md` load on demand for multi-step workflows (`browser-qa`, `click-path-audit`, `e2e-testing`, `verification-loop`, `agent-security-hardening`, etc.).
- Local MCP config (`.agents/mcp_config.json`) was intentionally removed because it had a hardcoded Windows path and required `ajv` (not installed in root `node_modules`). If you want `ecc-memory` locally, install `ajv` and configure a relative path in your local MCP config.
