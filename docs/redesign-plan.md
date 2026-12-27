# ApplyPilot redesign: full implementation plan (Version 1)

Written 26 December 2026 against commit `a0d2dee`. Line numbers refer to that commit.

- **Design to follow:** [ApplyPilot-Version-1.html](prototype/ApplyPilot-Version-1.html). Open it in any browser and use **All screens** to jump to a screen.
- **Agent plan:** [agent-rebuild-plan.md](agent-rebuild-plan.md) makes the agent accurate. This plan changes how the app looks and works on screen. Section 9 joins the two.

## 1. Goal

Rebuild every screen of `apps/web` to match Version 1, without losing a feature.

| Check | Target |
|---|---|
| Screens rebuilt | All in section 5 |
| Features lost | None (checklist in section 7) |
| Hard-coded colours in page and component files | 0 (today 1,373 hex codes in 70 shades, plus 636 Tailwind palette colours) |
| Text smaller than 14px | 0 |
| Dashboard at 1534 × 720 | Chart, "Waiting for you", the four numbers and the start of the list show without scrolling |
| Fields linked to their label | All (today 85 labels, none linked with `htmlFor`) |
| Accessibility errors in the automatic check | 0 |
| Works at 390px, 768px, 1024px, 1534px and 1920px | No sideways page scroll |

**Not included:** dark mode, Versions 2 and 3, a native phone app, and changes to how the agent fills forms.

## 2. Decisions needed

Work can start with the recommended choices. Tell me if you want something different.

| # | Question | Recommended |
|---|---|---|
| 1 | Can users turn off "stop before submit"? | No. Remove the switch and always stop, as in the prototype |
| 2 | One Agent and one Job queue menu item, but today both are per job site. How do they work? | The queue shows all sites with a site filter. Agent opens the site that needs you, otherwise the last one used |
| 3 | Can users edit the WhatsApp, referral, cover letter and daily summary texts? | Not yet. Show them as read-only. The database stores only the first email and the follow-up |
| 4 | Should the agent still apply on LinkedIn? | No, search and posts only, as in the prototype. LinkedIn prohibits automation and can restrict accounts |
| 5 | How is it released? | Small pull requests to `main`, one area at a time. No second copy of the app |

## 3. What must be true before the design is honest

The prototype shows things the current agent can't do yet. Showing them early would mislead users.

| In the prototype | Today | What to show until the agent is rebuilt |
|---|---|---|
| "Approve and send" | `continueAfterGate` (`browser-agent.service.ts:2446`) doesn't press Submit. After a review pause it only marks the job applied | "Press Submit on the page, then confirm", with the button **I submitted it** |
| "Applied, with proof" | No proof is saved | "Marked as applied" |
| "Applications confirmed" | The number is emails sent plus every job marked applied | "Applications", with the split between email and job sites |
| Question card with choices | The agent sends a text message and pauses | The message, and a box to reply |
| Every answer with its source | Not sent to the web app | Hide it |
| "$0.18 used of the $1.00 limit" | Cost isn't tracked | Hide it |
| "Did Fernbank go through?" | There is no "needs confirmation" status | Hide it until agent PR 2 |
| "Up to 10 at the same time" | 10 on a desktop, 3 on a server, or `MAX_PARALLEL_JOBS` | The real number from `/api/health` (section 6) |

## 4. Foundation

### 4.1 Colours and sizes

Put all values in `src/index.css`. Tailwind v4 turns them into classes such as `bg-primary`, `text-muted` and `rounded-card`.

```css
@import "tailwindcss";
@import "@fontsource-variable/inter";

@theme {
  --font-sans: "Inter Variable", system-ui, sans-serif;

  --color-primary: #204887;        /* buttons, active item, switches */
  --color-primary-hover: #173566;
  --color-navy: #183462;           /* splash, sign-in panel, browser bar */
  --color-sky: #85B2F9;            /* chart bars, logo arc */
  --color-tint: #EAF1FF;           /* active menu item, agent card */
  --color-tint-strong: #DCE8FF;    /* "done" label */
  --color-ink: #0F1B30;
  --color-nav: #45536B;
  --color-muted: #55627A;
  --color-line: #DEE5F0;
  --color-line-strong: #C6D0E0;
  --color-off: #7D8AA1;            /* switch that is off */
  --color-ground: #F7F9FD;         /* page */
  --color-soft: #F1F5FC;
  --color-soft-2: #EEF2F8;
  --color-surface: #FFFFFF;
  --color-danger: #B42318;         /* real errors only */
  --color-danger-soft: #FEF3F2;

  --radius-card: 16px;
  --radius-control: 10px;
  --breakpoint-nav: 861px;         /* sidebar appears */
}
```

The red is for error messages only. In the prototype you see it on the sign-in page.

| Text | Computer | Phone |
|---|---|---|
| Page title | 28px, 600 | 24px |
| Sign-in headline | 30 to 46px, grows with the screen | 26px |
| Dashboard main number | 56px, 600 | 52px |
| Other key numbers | 28px, 600 | 28px |
| Card title | 18px, 600 | 18px |
| Normal text, labels, buttons | 15px | 15px |
| Fields | 15px | 16px, because iPhones zoom in on smaller fields |
| Status words, small notes | 14px | 14px |
| Smallest allowed | 14px | 14px |

| Size | Computer | Phone |
|---|---|---|
| Buttons and tabs | 40px high, 36px in tables | 44px, 36px in tables |
| Fields | 42px high, 48px on sign-in | 46px, 48px on sign-in |
| Menu item | 42px high | 44px |
| Space inside a card | 18px | 18px |
| Space between cards | 16px | 16px |
| Widest content | 1,200px; search boxes 360px | Full width |

**Rules**
- One solid blue button per card or list row, for the main action. Others are white with a border. In "Waiting for you", only the first item has a solid button.
- Two kinds of tabs: solid blue for the parts of a page, and pale blue with a blue border for filters inside it.
- The dashboard chart is the only large blue card. Everything else is white, so it stays the first thing you see.
- Status is always a word. Solid blue means "needs you", pale blue means "done", grey means everything else.
- Red is for real errors, never for "skipped" or "waiting".
- Keep the current reduced-motion support. Animate only opacity and position, for 0.3 seconds or less.

Install `@fontsource-variable/inter` so the font comes from your own server. Today Inter is named in the CSS but never loaded.

### 4.2 Shared components

New folder `src/ui/`. Every page uses these instead of its own styles.

| File | Replaces or adds |
|---|---|
| `Button.tsx` | Main, secondary, link and icon buttons, with a loading state |
| `Card.tsx`, `PageHeader.tsx` | `.ap-card` and the page headers |
| `Field.tsx` | Text, number, select and long text, with linked label, hint and error |
| `Switch.tsx`, `Checkbox.tsx` | `ToggleRow` in `SettingsPage.tsx:47` |
| `Tabs.tsx` | Tabs with arrow keys; the open tab is kept in the address |
| `StatusChip.tsx` | The status colours now repeated in the Dashboard, queue, Outreach, drawer and agent pages |
| `Dialog.tsx` | All pop-ups. Built on the browser's `<dialog>`: Esc closes it and focus goes back |
| `Notice.tsx`, `Toast.tsx` | Success and error messages, read out by screen readers |
| `DataTable.tsx` | Queue table with tick boxes |
| `Skeleton.tsx`, `EmptyState.tsx` | Loading and empty screens |
| `Menu.tsx` | "More" menu |
| `ConfirmButton.tsx` | Asks before a delete |

Status words live in one file, `src/lib/status.ts`:

| Code | On screen | Style |
|---|---|---|
| `saved` | Saved | Grey |
| `queued` | Queued | Grey |
| `applying` | Applying | Grey |
| `waiting_captcha` | Solve the CAPTCHA | Needs you |
| `waiting_login` | Sign in | Needs you |
| `waiting_review` | Ready to check | Needs you |
| `needs_confirmation` (agent PR 2) | Did it go through? | Needs you |
| `applied` | Applied | Done |
| `skipped` | Skipped | Grey |
| `failed` | Failed | Error |

Email statuses get the same treatment: draft, approved, sending, sent, failed, skipped, replied, bounced.

### 4.3 Layout

`StepHeader.tsx` becomes `src/layout/AppShell.tsx`.

- **Desktop:** a 220px sidebar on the left (200px below 1,181px). It stays in place while the page scrolls. Content is up to 1,200px wide.
- **Below 861px:** the sidebar becomes a top bar that scrolls sideways.
- **Menu:** Dashboard, Agent, Job queue, Outreach, Job sites, Profile, Settings. The user's initials, name and Sign out are always visible at the bottom.
- **Badges:** Agent counts jobs waiting for you; Outreach counts drafts. Refresh them on page change and every 60 seconds while the tab is visible.
- **Important:** don't open the agent WebSocket from the sidebar. Opening it starts a browser on the server (`agent.routes.ts:169`). Count from `GET /api/jobs` instead, and make the site optional in `listJobs` (`client.ts:210`).
- Add a "Skip to content" link, one page title (`h1`) per page and a browser tab title per page.
- Remove `app-bg-watermark.jpg` from the signed-in app and the sign-in page, then delete it.

### 4.4 Addresses

| Address | Page |
|---|---|
| `/login`, `/profile`, `/platforms`, `/settings`, `/outreach`, `/dashboard` | Same as today |
| `/dashboard?tab=action` | Opens a tab directly. Also `analytics`, `phones`, `reports` |
| `/settings?tab=autopilot` | Works today. Keep the names `email`, `autopilot`, `template`, `resumes`, `referrals`, and make `email` work too |
| `/outreach?mode=import&source=ats` | Works today. Keep |
| `/agent` | New. Picks a site, then goes to `/platform/:platform` |
| `/platform/:platform` | Agent page for one site. Keep |
| `/queue`, `/queue?site=naukri` | New. All jobs, or one site |
| `/platform/:platform/queue` | Redirects to `/queue?site=…`, so old links work |

**How `/agent` picks a site:** the one with a job waiting for you; then one with a job being applied; then the selected one. If there is none, it goes to Job sites.

### 4.5 Splitting large files

Don't restyle the big files in place. Move the logic out first with no visible change, then build the new screen on it.

| Today | Move logic to | New screen pieces |
|---|---|---|
| `PlatformAgentStudioPage.tsx` (1,958 lines, 31 states) | `useAgentSession.ts` (WebSocket, reconnect), `useLiveViewport.ts` (picture, mouse, keys) | `BrowserPanel`, `JobTabs`, `GateCard`, `ChatPanel`, `ActivityList`, `SavedJobsDialog`, `CookiesDialog`, `PreferencesDialog` |
| `DashboardPage.tsx` (1,600 lines, 26 states) | `useDashboard.ts`, `usePhoneLeads.ts` | `ApplicationsHero`, `WaitingForYou`, `KpiRow`, and one file per tab |
| `EmailOutreachPage.tsx` (1,300 lines, 43 states) | `useOutreach.ts` | One file per import source, `EmailList`, `EmailEditor` |
| `SettingsPage.tsx` (1,200 lines, 59 states) | `useSettingsForm.ts`: one form object instead of 59 states | One file per section |
| `ProfilePage.tsx` (1,098 lines) | `useProfileForm.ts` | `ResumeCard`, `FactsCard`, `DetailsDialog` |
| `WorkspacePage.tsx` (1,020 lines) | `useJobQueue.ts` | `AddJobs`, `RunPanel`, `JobTable` |

Pages go in `src/features/<name>/`. Aim for under 300 lines a file.

## 5. Screens

Each screen needs these states, even where the prototype doesn't draw them: loading, empty, error with **Try again**, and saving.

### 5.1 Splash and sign-in
**Files:** `SplashScreen.tsx`, `LoginPage.tsx`
- **Don't change `SplashScreen.tsx`.** The ball drop, the wave and the rising "A" stay exactly as they are. The prototype runs a copy of that same code.

**How the splash lands on the sign-in page**

| Step | What happens | What the new page must provide |
|---|---|---|
| 1. About 2.7 seconds | The splash plays over the sign-in page, which is already loaded behind it | Render `LoginPage` during the splash, as today |
| 2. 0.7 seconds | The large logo shrinks onto the small ApplyPilot logo, and the navy shrinks from the full screen to the left half of the page | `data-login-logo` on the logo and `data-login-panel` on the left panel |
| 3. After landing | The headline appears, then the job list | A new `introPlaying` prop from `App.tsx` (`showSplash`). While it is true, everything on the left except the logo is hidden |

- **Logo:** use `ApplyPilotStackLockup` ("A" above the name), the same shape as the splash. The square logo with the name beside it would make the logo jump. Width is 152px, 128px on screens under 680px high, and 120px on phones. Put `data-login-logo` on a box with exactly that width.
- **Panel colour:** plain `#183462`, no gradient. The splash ends in this colour, so no edge shows. Today the panel is `#050f24`, so the colour jumps.
- **Phones:** show the navy header with the same two attributes. Today the panel is hidden on phones, so the logo has nowhere to land.
- Don't move or resize the logo while the splash plays, and don't animate it.
- After sign-in there is no second splash, same as today. The loading page shows until the data arrives.
- Keep `data-app-header-wordmark` on the name in the sidebar. The splash code can also land there, but the app doesn't use that today.

**Sign-in page**
- It fills the whole screen, edge to edge, with no floating card. Navy left side (53% of the width), white right side with the form in the centre (392px wide).
- Replace the drawn crystal and ocean (the code above `LoginPage`, and the drawing loop inside it). The new left side is plain HTML and one small SVG, with no canvas and no API call.
- **Sign in** shows three sample jobs: one ready to check, one being filled in, one next. **Create account** shows the 3 setup steps, the same as on the Dashboard.
- The lines behind them are the bent grid from the splash, so both belong together. Fixed SVG, never moving.
- A link under the button switches between the two and clears any error.
- The progress bar fills once. Nothing moves if the user prefers less motion.
- Below 861px: a navy header with the logo and headline, then the form.
- Keep show/hide password and "At least 6 characters". Errors appear above the fields and are read out by screen readers. In the prototype, open them from **All screens**: wrong password, no connection, and email in use.
- **Not in the prototype, must be built:** the button's disabled state while loading, and the notice after sign-up.
- New files: `features/auth/LoginPage.tsx`, `SignInPanel.tsx`.
- There is no "Forgot password" in the app or the API today. It needs a reset email and its own page, so plan it as a separate task before you open sign-up to the public.
- After sign-in, go to the Dashboard if the profile is ready. Today it always goes to Profile (`App.tsx`, `handleAuthenticated`).
- **API:** `login`, `signup`.

### 5.2 Dashboard
**Files:** `DashboardPage.tsx`, `DashboardPowerTabs.tsx`, `ApplicationDetailDrawer.tsx`, `SetupChecklistBanner.tsx`

| Part | Data |
|---|---|
| Big number and 14-day bars | `dashboardGetSummary` → `byDate`. Reuse the `timeline14` logic |
| Waiting for you | Jobs with a `waiting_*` status from `GET /api/jobs`, drafts to read (`kpis.emailQueued`), and report `gateNotes` |
| Four numbers | Last 7 days, replies and bounces, phone leads, sent today of the daily limit |
| Setup steps | `hasResume`, `smtpConfigured`, `savedSessionPlatforms`. Hidden when all three are done |
| By date | `byDate[].applications`, filters All, Email, Job sites, Replied. Keep bounced, queued and failed too |
| Details beside the list | Replaces the drawer. On a phone it opens as a full-screen dialog |
| To do today | `actionSheetGet` |
| Analytics and recall | `analyticsWeekly`, `recallSearch` |
| Phone leads | `phoneLeadsAddManual`, `phoneLeadsUpdate`, `phoneLeadsDelete` |
| Daily reports | `summary.reports` |
| Buttons | Scan jobs and Run and apply use `automationRun`. More: sync replies, follow-ups, test digest, test alerts |

Run and apply sends real emails, so ask first and show how many are approved.

### 5.3 Agent
**File:** `PlatformAgentStudioPage.tsx`
- **Left:** job tabs, address bar, live page and key buttons. **Right:** the card that needs you, then chat, then "What I'm doing". On a phone the card comes first.
- One card at a time: browser stopped, CAPTCHA, sign-in, check before sending, or stopped.
- Add a site picker in the page header. The prototype shows only the site name.
- "What I'm doing" uses `snapshot.plan` and the action messages.
- Keep the wheel listener with `passive: false`; `smoke.test.ts` checks for it by file name, so move that test with the code.
- Keep the picture scaled to 1280 × 800, or clicks will land in the wrong place. Test clicks after every layout change.
- Announce a new card to screen readers and keep the attention sound from `WorkspacePage.tsx:63`, with an off switch.
- **Buttons to keep:** Save login, Show what the agent sees, Use my Chrome login, Restart browser, Open in window (only if `externalPopout` is true).
- **API:** WebSocket, `agentContinue`, `agentSkipJob`, `agentStop`, `agentFocusJob`, `agentApplyJobs`, `agentUpdateRequirements`, `agentSaveSession`, `agentImportSession`, `agentRestart`, `agentPopout`, `agentDomMap`.

### 5.4 Job queue
**File:** `WorkspacePage.tsx`
- New: a site filter with "All sites". `GET /api/jobs` already returns every site when no site is given.
- Add jobs by search, link or CSV. Each needs a job site, so show the site picker in all three.
- Filters: All, Queued, Needs you, Applied, Other. Search box. Tick boxes with Apply, Mark applied and Delete.
- `agentApplyJobs` works for one site at a time. If the chosen jobs are from several sites, group them and ask which site to start with.
- It accepts up to 50 jobs; tell the user if they pick more.
- Always send `pauseBeforeSubmit: true`.
- On a phone each row becomes a card.
- **API:** `listJobs`, `addJob`, `importJobsCsv`, `searchPlatformJobs`, `updateJob`, `deleteJob`, `agentApplyJobs`, and the runner calls.

### 5.5 Job sites
**File:** `PlatformSelectPage.tsx`
- 14 cards with search, group filter and "Signed in only". Letter tiles all use pale blue; remove the 14 brand colours in `PlatformBadge.tsx`.
- Show "Search and posts only" on LinkedIn if you agree to decision 4.
- Keep Save login, Add a company careers page, and the AI engine and email status.
- **API:** `getPlatforms`, `selectPlatform`, `savePortalSession`.

### 5.6 Outreach
**Files:** `EmailOutreachPage.tsx`, `OutreachDiscoveryCards.tsx`
- **Find and import:** LinkedIn posts, open page, company boards and feeds, paste or CSV, one person, check an address.
- **Review and send:** list on the left, email on the right.
- Warn before leaving an email with unsaved changes.
- Before sending, show how many emails go out and today's limit.
- **API:** all `outreach…` calls, the `discover…` calls and `interviewDownloadIcs`.

### 5.7 Profile
**File:** `ProfilePage.tsx`
- First visit: only the resume upload. After reading it, show what was found.
- Then: contact details, facts, skills, resume, missing details, sections and projects.
- "All details" opens a dialog with 5 tabs. Eligibility questions start on "Ask me", never on a guessed answer.
- `requiresSponsorship` and `willingToRelocate` are true or false today, so "Ask me" needs a third value, "not answered", in the database, the API and the agent. Add it to agent PR 1. Until then show Yes and No.
- **API:** `updateProfile`, `uploadResume`, `analyzeResume`, `downloadResumeUrl`, `resumesList`, `projectsList`.

### 5.8 Settings
**Files:** `SettingsPage.tsx`, `SettingsPowerTabs.tsx`
- Sections: Email and replies, Targeting and safety, Message templates, Resumes and projects, Referrals and answers. AI engine and Trained answers open as dialogs.
- Open on Email and replies until email is connected. Today it opens on targeting.
- Saving targeting must keep sending `automationEnabled: false` and `sendWindowEnabled: false` (`SettingsPage.tsx:339,361`), because the daily schedule was removed on purpose.
- Never show a saved password or key. Show only the preview text from the API.
- **API:** `outreachSaveSettings`, `outreachTestSettings`, `automationSaveConfig`, `outreachTestDigest`, `alertsTest`, and the resume, project, referral and answer calls.

### 5.9 Dialogs
**Files:** `AgentConfigModal.tsx`, `AgentTrainingModal.tsx`, and the pop-ups inside the agent page
- AI engine, Trained answers, Use my Chrome login, Job preferences, Saved jobs, All details.
- Hide "Spending limit per job" until the agent rebuild stores it.

### 5.10 Chrome extension
**Files:** `apps/extension/popup.html`, `popup.js`
- New look only. Same buttons and same requests. Use a system font so nothing is downloaded.

## 6. Server changes

Small. Everything else already exists.

| Change | Where | Why |
|---|---|---|
| Add `maxParallelJobs` to `capabilities` | `health.routes.ts` | Show the real number |
| Always stop before submit, whatever the browser sends | `agent.routes.ts`, `browser-agent.service.ts:748-755` and `5954`, and the runner start call | Decision 1. Hiding a switch isn't enough, and typing "auto submit" in chat also turns it off |
| Refuse `apply-jobs` for LinkedIn | `agent.routes.ts` | Only if you agree to decision 4 |

The screens need no database change, except "Ask me" in section 5.7. If you choose editable WhatsApp and referral texts (decision 3), add columns in a new migration, `SCHEMA_STATEMENTS` and local storage together.

## 7. Features the prototype missed

While comparing the prototype with the code, I found these in the app but not in the prototype. **Keep them all.**

| Feature | Put it in |
|---|---|
| Telegram bot token field | Settings, Alerts, next to the chat ID |
| SSL/TLS switch | Settings, Email, Server settings |
| Recommendations | Dashboard, Analytics, above the tables |
| Join meeting link | Application details and To do today |
| Call button for a phone number | Application details |
| Scroll down button | Agent, key buttons |
| "What I found in your resume" list | Profile, after upload |

Before each pull request, open the old page and the new one together and tick off every button, field and message.

## 8. Testing

| Kind | Tool | Covers |
|---|---|---|
| Logic | `node:test`, as today | Status words, choosing a site for `/agent`, 14-day numbers, grouping jobs by site |
| Style guard | `node:test` | Fails if a page has a hex colour, a Tailwind palette colour or text under 14px |
| Screens | `@playwright/test` with fake API answers | Every screen in loading, empty, normal and error states |
| Look | Playwright screenshots at 390 and 1534px | Unplanned visual changes |
| Accessibility | `@axe-core/playwright` | Labels, contrast, roles |
| Real app | Playwright against the local API with file storage | The flows below |

Playwright is already used by the API; `@playwright/test` and `@axe-core/playwright` are new development packages. Run them as `npm run test:ui`, in a separate CI job. Update `package-lock.json`, because CI uses `npm ci`. Create the comparison screenshots on Linux, the same as CI, because Windows draws text differently.

**Flows to test**
1. Create an account, upload a resume, finish the 3 setup steps. Before that, let the splash finish at 390, 1024, 1534 and 1920px: the splash logo and the sign-in logo must match within 1px at the end. Also click to skip it.
2. Sign in with a wrong password, then a right one. Sign out.
3. Add a job by search, link and CSV. Filter, select, apply, mark applied, delete.
4. Agent: chat, CAPTCHA pause, sign-in pause, review pause, skip, stop, lost connection, browser restart.
5. Click and type in the live page at three window sizes.
6. Find an email, edit, approve and send it to a test mailbox only.
7. Save each settings section, reload, and check nothing changed by itself.
8. Phone leads: add, note, WhatsApp link, mark contacted, delete.
9. Open old links: `/platform/naukri/queue`, `/settings?tab=template`, `/outreach?mode=import&source=ats`.
10. Use only the keyboard for flows 2, 3 and 4.

**By hand before release:** Chrome, Edge, Firefox and Safari; a real Android phone and iPhone; 200% zoom; a screen reader on the agent page.

## 9. Order of work

| PR | What | Size | Depends on |
|---|---|---|---|
| R1 | Colours, font and type sizes. Point the old `--gp-*` names and old hex codes to the new blues, so the whole app matches at once | M | - |
| R2 | Shared components, `status.ts`, Playwright setup | L | R1 |
| R3 | Sidebar, addresses, redirects, badges | M | R2 |
| R4 | Splash and sign-in | M | R2 |
| R5 | Dashboard, all 5 tabs and details | L | R3 |
| R6 | Job queue and Job sites, server changes from section 6 | L | R3 |
| R7 | Agent: move logic out, no visible change | M | R3 |
| R8 | Agent: new screen and dialogs | L | R7 |
| R9 | Outreach | L | R3 |
| R10 | Profile and all details | M | R3 |
| R11 | Settings | L | R3 |
| R12 | Chrome extension | S | R1 |
| R13 | Clean-up: delete old styles, watermark and unused parts; turn on the style guard for every file; update `AGENTS.md` and `README.md` | M | All |

R4 to R6 and R9 to R12 can be done in any order. After R13, add `--color-*: initial;` at the top of `@theme`, so old palette classes stop working and mistakes show up.

**With the agent plan**

| Agent PR | When | Why |
|---|---|---|
| 1-2 (stop wrong answers, honest status) | **Before R1** | They protect real applications and add "needs confirmation" |
| 3-10 (engine, database, API) | At the same time as R1-R13 | Mostly in `apps/api`, so few conflicts |
| 11 (question, review and result cards) | After R8 | Uses `GateCard` and replaces the temporary texts in section 3 |

## 10. Risks

| Risk | What to do |
|---|---|
| A setting is lost when Settings is rebuilt | Test 7, and compare what is sent before and after |
| Clicks land in the wrong place in the live page | Test 5; move that logic without changing it |
| Users believe a job was sent when it wasn't | Follow section 3 exactly |
| Old and new styles are mixed for a while | R1 gives both the same colours |
| Two people edit the same large file | One pull request at a time per page |
| A new page has a serious bug | Revert that one pull request; there are no database changes to undo |

## 11. Done means

A pull request is done when:
- [ ] The screen matches the prototype at 390px and 1534px
- [ ] Every old button, field and message is there, or listed as removed on purpose
- [ ] Loading, empty, error and saving states work
- [ ] It works with the keyboard only, and the accessibility check has no errors
- [ ] No hex colours, palette colours or text under 14px in the new files
- [ ] CAPTCHA, sign-in and review pauses still stop the agent
- [ ] No password, key, cookie or token appears on screen or in the console
- [ ] `npm run typecheck`, `npm run build`, `npm run test` and `npm run test:ui` pass

The redesign is done when all 13 pull requests are merged, the 10 flows pass, and someone new can set up the app and start one application without help.
