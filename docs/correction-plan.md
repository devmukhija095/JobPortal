# ApplyPilot correction plan

**Goal:** fix everything that does not work, so that one run finds suitable jobs, applies on job sites and by email, and never sends anything you did not allow.

**Your rule:** no feature is removed. Features that are little use to a new user move out of the way, into "All tools".

**Status:** plan only. No app code has been changed. Checked on 28 December 2026.

This plan replaces steps 1 to 3 of `docs/simple-plan.md`. The new screens come after it.

---

## 1. What gets fixed

| # | Problem | Fixed in |
|---|---|---|
| 1 | "Run and apply" sends emails you have not approved | Step 1 |
| 2 | No minimum match, so poor matches can be emailed | Step 2 |
| 3 | Company boards and job feeds save unsuitable jobs | Steps 2 and 5 |
| 4 | Wrong interview dates and times | Step 3 |
| 5 | Searches with "Fresher" in the title fail on some sites | Step 4 |
| 6 | Looking for emails on other sites reads only the page that is open | Step 6 |
| 7 | "Run and apply" does not apply on job sites | Step 7 |
| 8 | Nothing runs daily | Step 8 |
| 9 | Indeed asks to prove you are human | Step 9 |

**Four more problems I found while writing this plan**

| # | Problem | Where | Fixed in |
|---|---|---|---|
| 10 | With no interview date, the calendar file invents one: tomorrow, at the current time | `reply-intelligence.service.ts`, `buildInterviewCalendarIcs` | Step 3 |
| 11 | Company boards look at the first 20 jobs only, before checking if they fit. On a big board, the jobs for you may never be seen | `discovery.service.ts`, `crawlPublicAtsBoards` | Step 5 |
| 12 | A form waiting for your review stops the queue from starting its next group of jobs. The filled form is only an open browser tab, so a restart loses it | `browser-agent.service.ts`, `runBatchQueueLoop` | Step 7 |
| 13 | A run keeps the web page waiting until it ends, and its lock lasts 15 minutes. A longer run could be started twice | `dashboard.routes.ts` and `automation-scheduler.service.ts` | Step 7 |

---

## 2. Rules for every step

1. Nothing is sent without your approval, unless you turned on "Send for me" for that channel.
2. Never automatic: passwords, one-time codes, "prove you are human" checks, guessed answers, agreeing to terms.
3. If the app is not sure that something was sent, it asks you. It never sends again by itself.
4. Every fix starts with a test that fails today and passes after the fix.
5. Every database change works in all three storage types (local files, PostgreSQL, Supabase).
6. One step is finished and checked before the next one starts.

---

## 3. The steps

### Step 1. Never send an unapproved email (small, first)

**Why it happens:** `runApplyInternal` passes `forceIncludeDrafts: true`, which skips your "review first" choice.

**Changes**

| File | Change |
|---|---|
| `services/automation-scheduler.service.ts` | Remove `forceIncludeDrafts: true`. Keep `allowAutoDrafts: true`, which already sends drafts only when sending is set to automatic |
| `services/outreach-runner.ts` | Delete the `forceIncludeDrafts` option completely, so it cannot be used again |
| `services/outreach-runner.ts` | Report how many drafts are waiting: "3 sent, 5 waiting for your approval" |
| `web/src/pages/DashboardPage.tsx` | The question before a run shows real numbers: how many are approved, and how many drafts will stay unsent |

**Tests**
- Review first: 1 approved email and 2 drafts. Exactly 1 is sent.
- Automatic: all 3 are sent, up to the daily limit.
- A draft that failed before is not sent again without approval.
- Two existing tests expect drafts to be sent (`dashboard-automation.test.ts` and `upgrades.test.ts`). They get an approval step first. I change them on purpose, because they protect the wrong behaviour.

**Done when:** no path in the app sends a draft in "review first" mode, unless you select that email yourself.

---

### Step 2. Only jobs that fit you (medium)

**Why it happens:** `minMatchScore` starts at 0, and the score alone is not enough. In my test, "Senior Java Developer" in Hamburg got 54% for a fresher in Pune.

**Changes**

New file `services/job-fit.service.ts`, used by site search, boards, feeds and emails. It checks in this order:

| Check | Rejects | If the job does not say |
|---|---|---|
| Role | A different kind of work, using the existing `scoreRoleMatch` on **all** your job titles, not only the first | Goes to "not sure" |
| Experience | Senior, lead, principal or manager titles for someone with under 3 years. Also "3 to 6 years" when you have 0 | Allowed |
| Place | Other countries, unless the job is remote and open to India | Goes to "not sure" |
| Pay | Below your lowest pay | Allowed |
| Age | Older than your limit (30 days today) | Allowed |
| Already applied | The same link, or the same company and title | Not possible |

- The answer is **fits**, **not sure** or **does not fit**, with one plain reason.
- **Not sure** always waits for you, even with "Send for me".
- `minMatchScore` starts at **50** for new accounts. An account still on 0 gets a message, not a silent change.
- An email with no score counts as "not sure". Today it passes the filter.

**Tests:** 60 sample jobs marked by hand as good or bad, for a fresher, for 3 years and for 8 years of experience. The starting number of 50 is confirmed or changed from this result.

**Done when:** no job from the wrong field, the wrong country or the wrong level is accepted, and at least 9 of 10 good jobs are kept.

---

### Step 3. Correct interview times (small)

**Why it happens:** `extractInterviewTimestamp` reads only "January 15", treats every time as UTC, and uses the current year.

| Email says (read on 28 December 2026) | Today | After the fix |
|---|---|---|
| January 15 at 11:00 AM IST | 15 Jan **2026**, 4:30 pm | 15 Jan 2027, 11:00 am |
| 15 January at 11:00 AM | Nothing | 15 Jan 2027, 11:00 am |
| 15/01/2027 at 11 am | Nothing | 15 Jan 2027, 11:00 am |
| Tuesday at 11:00 AM | Nothing | 29 Dec 2026, 11:00 am, marked "please check" |
| Tomorrow at 4 pm | 9:30 pm | 4:00 pm |
| "Next week some time" | Nothing | "Date not clear", no calendar entry |

**Changes**
- `services/reply-intelligence.service.ts`: read day-first dates, weekdays and time zones (IST, GMT, UTC, US zones). With no zone, use your own time zone setting (`automationTimezone`).
- A date without a year means the next time that date comes. It is never in the past.
- The result says whether it is sure. If not, the app shows "Please check this time" beside the original words.
- `buildInterviewCalendarIcs` no longer invents a date. Without one, the app asks you to type it.
- `services/imap-sync.service.ts` passes your time zone on.
- Interview times already saved are worked out once more from the saved reply text. A time you typed yourself is never changed.

**Tests:** 25 real-style sentences, the turn of the year, and US summer time.

**Done when:** all 25 give the right time or say "not clear". None gives a wrong time.

---

### Step 4. Searches that work with "Fresher" (small)

**Why it happens:** the whole title goes into the site's address. `wellfound.com/role/frontend-developer-fresher` does not exist. Internshala returned 20 unrelated jobs, which were then dropped.

**Changes**
- `services/job-search.service.ts`: split what you typed into **role** ("Frontend Developer"), **level** ("Fresher") and **place**.
- `services/platform-registry.ts`: the address uses only the role and place. The level uses a site's own filter if I can confirm that it works. If not, the check from step 2 handles it.
- If a search gives nothing suitable, try once more with your next job title, then say so plainly.
- `scripts/check-sites.ts`: also search "Frontend Developer Fresher" in Pune, so this mistake is noticed next time.

**Tests:** 12 example titles, such as "React Developer Fresher", "Junior UI Developer" and "Intern", plus a live check of all searchable sites.

**Done when:** Internshala and Wellfound give suitable jobs, or an honest "none today".

---

### Step 5. Company boards and job feeds (medium)

**Changes in `services/discovery.service.ts`**
- Read the **whole** board, check each job with step 2, then keep the best 20. Today it cuts to 20 first.
- Save only jobs that **fit** or are **not sure**, with the reason. Today all of them are saved as ready to apply.
- Type a company name or paste its job page. The app finds the right board, so nobody types `greenhouse:stripe`. If it cannot find one, it says so.
- One slow or broken source does not stop the others.
- Feeds stay **off** to start for people in India, with the note: "Mostly remote and foreign jobs". In my test they gave 6 jobs, none in India.

**Hiring email finder:** it found 0 addresses at 6 large companies. It stays as a manual tool, and its result says "Most large companies do not show one".

**Tests:** a saved board with 300 jobs where the only suitable ones are after number 200, a wrong company name, and a feed that is down.

**Done when:** a fresher in Pune gets no "Account Executive in Dublin", and the suitable jobs after number 200 are found.

---

### Step 6. Real searching for hiring emails (medium)

**Why it happens:** for every site except LinkedIn, `runScanInternal` uses `current_page` mode, which reads whatever page happens to be open.

**Changes**
- LinkedIn keeps its search of hiring posts.
- For other sites, the run does the normal **job search** (step 4). If a found job shows a public email or phone number in its text, that is saved too.
- "Read this page" stays as a tool that you use yourself.
- Never open hidden contact details, and never collect addresses that the job does not show for applying.
- The starting list is no longer only LinkedIn. It is the sites you switched on.
- Each site reports its own result: found, nothing suitable, sign-in needed or not reachable.

**Tests:** practice pages with an email in the job, no email, a sign-in page and a slow page.

**Done when:** a run with 4 sites searches all 4, and one blocked site does not stop the other 3.

---

### Step 7. One run that really applies (large, the main step)

#### 7a. A run that can be followed and stopped

- New file `services/daily-run.service.ts` with these stages: **search → choose → fill in forms → write emails → send or wait → replies → summary**.
- The button starts the run and returns at once. The page then shows live progress.
- Each finished stage is saved. After a restart, the run carries on from there.
- The lock is renewed every minute while the run works, so a second run cannot start.
- **Stop** works at every stage and says what was already sent.

| Address | What it does |
|---|---|
| `POST /api/automation/run` | Starts the run and returns its number |
| `GET /api/automation/run/current` | Stage, counts and what needs you |
| `POST /api/automation/run/stop` | Stops it |

#### 7b. Applying on job sites

- Takes the best jobs that **fit**, up to the daily limit, and gives them to the existing `applyQueueJobs`, one site after another.
- The daily limit counts applications from the Agent page too.
- At most 2 forms at the same time to start, with a pause between applications.

#### 7c. Forms that wait for you without blocking

Today, a form waiting for review keeps its tab open and holds up the queue. New way:

1. The agent fills in the form and saves **what it answered**, a picture of the form and the list of questions.
2. It closes the tab and goes on to the next job.
3. You approve, one by one or all together.
4. The agent opens the form again, fills in the approved answers and compares the questions with the saved list.
5. **Same questions:** it sends. **Something new or different:** it does not send, and it asks you.

Passwords, codes and hidden trap fields are never saved. Saved forms are deleted after sending, or after 14 days.

#### 7d. Who presses send

- New setting for job sites: **Ask me first** (start) or **Send for me**. It is separate from the email setting.
- "Send for me" sends only if the job **fits**, every answer comes from your profile, and the limit is not reached.
- If the app stops while a form is being sent, the job becomes **needs confirmation**. It is never sent again by itself.

#### Database, new file `0012_daily_run.sql`

| What | Holds |
|---|---|
| Table `daily_runs` | Day, stage, status, counts, start and end. Only one automatic run per person per day |
| Table `prepared_applications` | Job, answers, question list, picture, status, delete date |
| New settings | `portal_send_mode`, `portal_daily_limit`, `autopilot_enabled` |

The same change goes into `postgres-store.service.ts` and the local file storage.

**Tests, all on practice sites**
- One press: 3 forms prepared and 2 emails written, none sent in "Ask me first".
- Send all: all 5 are sent, each once, with proof.
- A question changes between filling in and sending: it is not sent.
- The app is closed at each stage and opened again: it carries on, with no double sending.
- One site needs a sign-in: the others finish.
- Stop in the middle, and two runs started at once.
- All 40 practice applications still pass.

**Done when:** one press does the whole job on the practice sites, and nothing is ever sent twice.

---

### Step 8. Autopilot every day (medium)

**Why it does not run:** `tick()` only checks replies. The daily run was taken out in commit `f311eb9`.

**Changes in `services/automation-scheduler.service.ts`**
- Start the run from step 7 at your chosen time, in your time zone.
- If the computer was off, run once when it is next on that day. Days that were missed are not added together.
- At most one automatic run per day, even with two copies of the app running.
- **A new switch, `autopilot_enabled`, off for everyone.** The old switch does nothing today. If I used it again, accounts that have it on could suddenly start applying.
- Check replies every 30 minutes when email is connected and you allowed it, even with Autopilot off.
- After three days in a row with an error, Autopilot turns itself off and tells you why.
- Sending hours: connect the existing check `isInsidePreferredSendWindow`, which nothing uses today. Outside those hours, emails wait.

**Tests:** a clock moved through 7 days, computer off at run time, change of time zone, two copies running, and switching off during a run.

**Done when:** 7 pretend days give exactly 7 runs, or fewer when the computer was off all day.

**Note:** the app and the computer must be on. A web server alone cannot use some job sites, because they block hidden browsers.

---

### Step 9. Indeed and other human checks (small)

A human check **will not be bypassed**. The app handles it better instead:

- The site moves to **Needs you** and the run goes on.
- One clear button opens that page. After you finish the check, the search carries on by itself.
- The app waits longer before trying that site again: 6 hours, then a day.
- Indeed is off for new accounts until you turn it on.

**Done when:** an Indeed check never stops or slows the other sites.

---

### Step 10. Move extra features out of the way (medium)

No feature is deleted. Until the new screens are built, they go into one "All tools" page in the current app.

| Feature | Change |
|---|---|
| Hiring email finder, job feeds, company boards | All tools, Find jobs |
| Question and pitch writer | All tools. It uses the AI and your resume, not fixed sentences, and you check the text before it is used |
| Sending hours, slow start for new email accounts | Work by themselves, and can be changed in All tools |
| "What the agent sees", webhook alerts | All tools, under "For developers" |
| Analytics | Shown after 20 applications, because fewer say nothing |
| Referrals | Shown on a job when you know someone there |

**Done when:** every feature in today's app can be opened from its new place. I check this against a full list.

---

## 4. Order and why

| Part | Steps | What you get |
|---|---|---|
| **A. Safe** | 1, 2, 3 | Nothing unapproved is sent, no unsuitable jobs, correct interview times |
| **B. Finds jobs** | 4, 5, 6, 9 | Searches that work on all your sites |
| **C. Automatic** | 7, 8 | One press, then every day by itself |
| **D. Simple** | 10, then the new screens from the demo | Easy for a new user |

Part C comes after A and B on purpose. If applying became automatic first, it would send poor applications faster.

---

## 5. Checks after every step

1. Type check, build and all automatic tests
2. The new tests for that step, in local file and PostgreSQL storage
3. All 40 practice applications. If one that passed before now fails, the step is not finished
4. A live search on the job sites, after steps 4, 5, 6 and 9
5. The whole path as a new user, on computer and phone size, after steps 1, 7, 8 and 10

**Never used in tests:** real applications, real companies' forms being sent, or real people's email addresses. Emails go only to a small mail server on this computer.

**What I cannot test alone:** Supabase needs a test project, and sending from your real Gmail needs you. After step 7, you send one email to yourself and approve one real application.

**If something goes wrong:** each step is its own commit, so it can be taken back alone. Database changes only add things, so the older version still works.

---

## 6. Finished means

| Measure | Today | Goal |
|---|---|---|
| Emails sent without approval in "review first" | Possible | 0 |
| Sent twice | Not tested over a restart | 0 |
| Jobs from the wrong field, country or level | Many from boards and feeds | 0 in the 60 samples |
| Wrong interview times | 3 of 5 examples unread, 2 wrong | 0 wrong |
| Sites used in one run | LinkedIn, for emails only | All sites you switched on |
| Runs per day without a press | 0 | 1 |
| Features lost | | 0 |

---

## 7. What I cannot promise

- Every job sent by itself. New questions and human checks will wait for you.
- That job sites never change. The site check shows when one does.
- That a job site accepts automation. Some do not allow it in their rules and may limit an account, so the limits start low.

---

## 8. Your decisions

I use my suggestion unless you say otherwise.

| # | Question | My suggestion |
|---|---|---|
| 1 | Daily limit to start | 10 job-site applications and 10 emails |
| 2 | Who presses send at first | You do |
| 3 | Autopilot time | 8:00 in the morning, because you can then answer questions soon after |
| 4 | Lowest match | 50%, confirmed by the 60 samples |
| 5 | How far to go before you check | Part A first, then you look |
