# ApplyPilot made simple: the plan

**Goal:** a fresher uploads a resume, answers a few questions, and turns on one switch. After that, ApplyPilot finds jobs, applies on job sites and applies by email every day. The user only steps in when something needs them.

**Status:** waiting for your approval. No app code has been changed.

---

## Part A. What I found

I used the app as a new fresher on 28 December 2026: my own test account, a made-up resume (Frontend Developer, Pune), and empty test data. No email account was connected and nothing was sent.

### What already works well

| Thing | Result |
|---|---|
| Resume upload | Filled 16 parts of the profile by itself, in under 9 seconds |
| Job search | Internshala gave 2 matching jobs for a fresher and removed 28 unrelated links |
| Safety | The agent stopped at the LinkedIn sign-in and did not try to get past it |

### What is wrong

| # | Problem | How I know |
|---|---|---|
| 1 | **Nothing runs by itself.** There is no daily run. The background timer only checks for email replies | `automation-scheduler.service.ts`, `tick()`. The daily run was removed in commit `f311eb9` |
| 2 | **The "Run and apply" button does not apply on job sites.** It only looks for hiring emails and sends emails. Jobs it finds are saved and left there | The run never calls `applyQueueJobs`. Only the Agent and Job queue pages do |
| 3 | **"Run and apply" can send emails you have not read.** The message says it sends "approved" emails, but it also sends drafts, even when you chose "review first" | `forceIncludeDrafts: true` in `runApplyInternal` |
| 4 | **A new user's run looks only at LinkedIn**, which needs a sign-in. So the first run finds nothing | My run: 0 emails found, "paused", 2 problems listed |
| 5 | **Too many choices.** About 200 buttons and links across 8 screens for a user with no jobs yet | Counted on screen, table below |
| 6 | **Too many steps.** To apply on one site: upload, save, pick a site, sign in, save login, open queue, search, run, approve. Then again for the next site. Emails are a separate path | Walked through it |
| 7 | **Words a fresher will not know:** ATS, SMTP, IMAP, crawl boards, warm-up ramp, `{{atCompany}}`, `greenhouse:slug` | On Outreach and Settings |
| 8 | **Messages from one site show up on another.** While I searched Internshala, the page told me to sign in to LinkedIn "in the left screen", which is not on that page | Job queue page |

| Screen | Buttons and links | Boxes to fill |
|---|---|---|
| Job sites | 47 | 2 |
| Dashboard | 33 | 0 |
| Profile (with its side panel) | 28 | 12 |
| Agent | 27 | 3 |
| Settings, targeting page only | 19 | 7 |
| Outreach | 17 | 1 |
| Settings, message page only | 16 | 3 |
| Job queue, empty | 14 | 6 |

---

## Part B. The new app

### First time: three steps, one screen each

1. **Add your resume.** The app reads it and fills in your details.
2. **Check a few things.** Job role, city, and only the answers missing from the resume, such as notice period or work permission. Each is asked once and remembered.
3. **Connect.** Your email, and the job sites you want. Each can be skipped and done later. Then one button: **Start applying**.

### After that: three screens instead of seven

| Screen | What is on it |
|---|---|
| **Home** | One switch, **Autopilot on or off**. Four numbers for today: found, applied, emailed, needs you. Below it, the things that need you, one at a time, each with one clear button. A small "Watch the agent" link |
| **Applications** | One list for everything, job sites and emails together. Four filters: Needs you, In progress, Sent, Replies. Click one to see every answer that was given, and the proof |
| **Profile** | Resume, details, saved answers, connected email and job sites |

Settings moves under your name and holds only: how sending works, the daily limit, the run time, and **Advanced**.

### What happens in a daily run

1. Search all chosen sites and free job feeds for your role and city
2. Remove poor matches, old jobs, closed jobs and jobs you already applied to
3. Pick the best ones, up to your daily limit
4. **Job-site jobs:** the agent opens each one, fills in the form and attaches the resume
5. **Email jobs:** writes a message for that job, attaches the resume
6. Send, or wait for you, depending on your choice below
7. Check for replies, and show one short summary on Home

If one site needs a sign-in or shows a "prove you are human" check, that site waits in **Needs you** and the others carry on.

### Who presses send

| Choice | What it does |
|---|---|
| **Ask me first** (starting choice) | Everything is prepared for you. You see a list in the morning and press **Send all**, or check them one by one |
| **Send for me** | You turn this on yourself, separately for emails and for job sites. It sends only when the match is good, every answer comes from your profile, and the daily limit is not reached. Anything uncertain still waits for you |

Never automatic, in either choice: passwords, one-time codes, "prove you are human" checks, guessed answers, and agreeing to terms.

---

## Part C. What goes away

Nothing you have saved is deleted.

**The app does it for you, so the button goes**

- Best resume for each job
- Checking that an email address is real
- Sending fewer emails in the first days, so your mail is not marked as spam
- Checking for replies
- Searching company sites and job feeds
- Saving a site's sign-in

**Moves into Advanced**

- Choice of AI engine and your own key
- Follow-up emails (off until you turn it on, because it sends mail)
- Extra resumes, projects, message wording, PDF cover letter
- Adding a job by link or CSV
- Telegram and other alerts
- The full live browser with its manual controls

**Removed from the screens**

- Board view, the 14-site grid, and the "Show what the agent sees" view
- Email safety check page, crawl boards box, manual feed buttons
- Separate tabs for by date, to do, analytics, recall and daily reports. The useful parts become the four numbers and the one list
- Phone leads page. A phone number is shown on its job instead
- Referrals page

The code for removed parts stays for now. I delete it at the end, only after you have used the new version and agree.

---

## Part D. Order of work

| Step | What I do | Finished when |
|---|---|---|
| **0. Demo** | A clickable demo of the three setup steps and three screens, in the same Daylight look and Horizon logo | You say yes to it |
| **1. Fix sending** | "Run and apply" sends only emails you approved, unless you chose "Send for me" | A test proves an unread draft is never sent |
| **2. One daily run** | Join search, job-site applying and emails into one run, with limits, Stop, and carry on after a restart | One press on practice sites fills in job forms and prepares emails |
| **3. Autopilot switch** | Runs every day at the chosen time. If the computer was off, it runs when it is next on, once a day at most | A test moves the clock through several days |
| **4. Setup** | The three first-time steps | A new account reaches Start in 3 screens |
| **5. New screens** | Home, Applications, Profile, and the short Settings. Old links lead to the right new place | Every old feature is in its new place or on the removed list |
| **6. Clean up** | Plain words everywhere, phone layout, remove old screens | You agree to the removal |

Steps 1 to 3 come before the new screens on purpose: a simple screen on top of a run that does not apply would only look finished.

### Checks after every step

- Type check, build and all automatic tests
- All 40 practice applications. If one that passed now fails, the step is not finished
- The full fresher walk again with a new test account, on computer and phone sizes

### Targets

| Measure | Today | Target |
|---|---|---|
| Items in the menu | 7 | 3 |
| Buttons and links across the main screens | About 200 | Under 50 |
| Screens before the first run can start | 4 or more | 3 |
| Presses needed each day | Many, for each site | 0 with "Send for me", 1 with "Ask me first" |
| Job sites used in a run | 1 (LinkedIn, emails only) | All chosen sites |
| Emails sent without your approval in "Ask me first" | Possible | 0 |

---

## Part E. What I cannot promise

- **Not every job will be sent by itself.** Some sites stop automation or ask new questions. Those wait for you.
- **Job sites may limit accounts that apply too fast**, and some do not allow automation in their rules. So the daily limit starts low, and "Ask me first" is the starting choice.
- **The app must be running.** In earlier tests, Naukri, Indeed, Glassdoor, Foundit and Instahyre gave no jobs in a hidden browser, so those need it to run on your computer with a visible browser, not only on a web server.
- **Email needs one set-up by the user.** Gmail asks for a special app password. I will show it step by step with a direct link. A "Sign in with Google" button is possible later, but Google must first approve the app.

---

## Part F. Your decisions

| # | Question | My suggestion |
|---|---|---|
| 1 | Start with the clickable demo, or build straight away? | Demo first |
| 2 | What should a new user start with? | Ask me first |
| 3 | Daily limit to start | 10 job-site applications and 10 emails |
| 4 | Sites switched on for a fresher | Internshala, Naukri, LinkedIn, Indeed, company sites |
| 5 | Which AI does the agent use? | The built-in one, free and with no key. Claude stays in Advanced for people with a key. If you want every user to have Claude, you would pay for one shared key |
