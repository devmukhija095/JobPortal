# ApplyPilot fix plan: Apply, Run, Search and the rest

Written 27 December 2026 against commit `c06b07e`. Line numbers refer to that commit. Nothing in part C is fixed yet.

- **Part A:** what is already fixed
- **Part B:** what was tested and what happened
- **Part C:** the fixes, step by step
- **Part D:** how everything is tested before it goes live
- **Part E:** what is needed from you

---

## Part A. Already fixed (live on `main`)

| Area | What changed | Result |
|---|---|---|
| Live browser speed | Pictures are sent in a lighter form, fewer page checks, moving the cursor no longer redraws the whole page | Click to picture: 66 ms. 26 pictures a second |
| CAPTCHA and sign-in check | 2 page calls instead of about 15 | 8 ms per check |
| Stop button | Stops the work at once | 20 ms |
| Claude agent | New step-by-step agent that looks, acts, checks and asks you. Used only when a Claude key is saved | Tested with a pretend Claude only |
| Safety rules in code | Refuses guessed facts, passwords, codes, hidden trap fields and consent boxes | **Claude agent only.** The built-in agent does not have all of these rules |
| Design | All screens in the Daylight glass design | Done |

---

## Part B. What was tested

### B1. Working

| Feature | Test | Result |
|---|---|---|
| Sign up, log in, wrong password | Through the real server | Works |
| Profile save, resume upload and download | PDF and TXT | Works, except 2 details (see fix 5.1) |
| Jobs: add, change, no duplicates, CSV | Includes quotes and commas in the CSV | Works |
| Trained answers | Add, list, delete | Works |
| Outreach | Real sending to a small local mail server | Works: finds emails and phones, writes drafts, attaches the resume, never mails the same person twice |
| Email address check | Typo, fake domain, real domain | Works |
| Cover letter, digest, WhatsApp links, phone leads | One run each | Works |
| Resume versions, projects, Q&A, contacts, referrals | One run each | Works |
| Weekly numbers, recall, interview calendar and prep sheet, action sheet | One run each | Works |
| Company job boards | Greenhouse, Lever, Ashby | Works |
| Run with 5 jobs at once | Continue, Skip, Switch job, Stop | Works |
| Automatic sending | 2 forms sent and proved, 1 form with a missing answer | Works: it stopped and asked for the missing answer |
| Safety | 40 practice applications | 0 invented answers, 0 sends without permission. These practice forms have few tricky company questions, so they did not show problem 1 below. New ones are added in step 2 |

### B2. Not working

| # | Problem | Proof | Fix |
|---|---|---|---|
| 1 | Wrong answers typed into company questions | Real Ramp and GitLab forms | Step 1 |
| 2 | Some forms are not finished | 6 of 40 practice applications | Step 2 |
| 3 | "Fill the form" doesn't stop and ask for your review | 7 of 40 practice applications | Step 2 |
| 4 | Closed job is shown for review instead of skipped | Queue run | Step 2 |
| 5 | Queue page shows nothing during a run | Pressed Apply, then opened the page | Step 3 |
| 6 | Wrong step and misleading button on the Agent page | Screenshot | Step 3 |
| 7 | Job search fails or gives unrelated jobs on most sites | One search on each of 14 sites | Step 4 |
| 8 | "search React Developer in Bengaluru" searches for another role | 7 example sentences | Step 4 |
| 9 | Resume, job feeds and link check mistakes | One run each | Step 5 |

**Correction to my earlier report.** My first search test used a hidden browser, and sites block that more often. With a visible browser, **Indeed and Glassdoor find good jobs**, and Naukri and Instahyre show no CAPTCHA but still return nothing. This matters because your live server can only use a hidden browser.

### B3. Not tested yet

- Real Claude (needs a key and costs a little)
- Job sites while signed in
- The live website
- Resume upload on real company forms, and DOCX resumes
- Reading replies from a real mailbox
- A full Autopilot run
- Some buttons on Dashboard, Settings and Agent

---

## Part C. The fixes

The order matters. Step 1 comes first because a wrong answer sent to a company can't be taken back.

### Step 1. Correct answers only

**Cause.** `resolveLegacyFieldValue` (`browser-agent.service.ts:647`) joins the question, placeholder, name and id into one text, then looks for a single word anywhere in it.

| Real question | Word it matched | What it typed |
|---|---|---|
| "…not a bot auto-applying to the **role**…" | role | Full Stack Engineer |
| "Have you previously worked at or consulted for **GitLab**…" | gitlab | GitHub link |
| "…create an accessible **experience**…" | experience | 3 |
| "Please elaborate on your **experience** building…" | experience | 3 |
| Any large text box | none needed | Your profile summary |

**Fixes**

| # | Change | Where |
|---|---|---|
| 1.1 | New file that decides what a question really asks: a known detail, a yes/no question, a question in your own words, or unknown | new `agent/question-match.ts` |
| 1.2 | A known detail is filled only when the **whole** label means that detail, such as "Notice period" or "How many years of experience do you have?" | same file |
| 1.3 | Long questions, yes/no questions and "explain / describe / why" questions are never filled from a single word. They go to "Ask me" | same file |
| 1.4 | "Years of experience **with Python**" is asked, not filled with your total years | same file |
| 1.5 | The profile summary goes only into "Summary", "About you" or "Cover letter" boxes | `:905` area |
| 1.6 | "Current location" uses your profile, not the city you are searching in. I found this by reading the code; it needs a test | `:832` |
| 1.7 | The built-in agent gets the same safety rules as the Claude agent | `agent/answer-guard.ts` |
| 1.8 | Before "Ready", a list shows every question, the answer and where it came from | Agent page |
| 1.9 | Automatic sending stops if any answer is not an exact match | `:7230` area |

**Finished when**
- 0 wrong answers on all practice forms and on 10 real company forms, with sending blocked
- The Ramp and GitLab questions above are asked, not answered
- Correct fields stay at 92% or better; no simple form gets worse

**What you will notice:** the agent will ask you more questions at first. Your answers are saved, so the same question is not asked again.

### Step 2. Finish every form

| # | Problem | Cause found | Fix |
|---|---|---|---|
| 2.1 | Stops at step 2 of a 3-step form | The "Next" button is read as "Back", because a button without a label takes the text of the item before it (`:5125`) | Buttons and links always use their own text first |
| 2.2 | Picks no job when two companies have the same title | Same cause: "Apply at FakeCorp" is read as "FakeCorp — Remote". The request also saved "Orbit" as your location | Same fix, then match title **and** company |
| 2.3 | Can't choose between similar titles | "fill contact fields" in the request makes it look for a form only (`:1220`) | Open the right job first, then fill |
| 2.4 | A field that appears after another answer stays empty | The page is read once per step | Read again after filling, until nothing new appears |
| 2.5 | Forms built as "shadow" components are invisible | The page reader only looks at the normal page (`:4982`) | Also look inside open shadow parts |
| 2.6 | Form in a new tab is not followed | Request contains "fill", so Apply is never pressed (`:3480`) | If no form is open, press Apply, follow the tab, then fill |
| 2.7 | "Fill the form" doesn't stop for review | Fill ends without the review check (`:3480`) | Run the same review stop as Apply |
| 2.8 | Closed job is not skipped | The wording "This job posting is closed and no longer accepting applications" is not in the list (`ats-playbooks.ts:266`) | Add common wordings; skip in queue runs too |
| 2.9 | Questions shown as "Gender SelectFemaleMale" | The label includes the dropdown's options (`:5115`) | Take the options out of the label |
| 2.10 | Some required fields may be missed | Only the normal `*` counts as required (`:5151`); Lever uses `✱` | Accept both, and test it |

**Finished when**
- At least 38 of 40 practice applications pass (27 today)
- 10 **new** practice forms, written before the fixes, also pass 8 or more. This shows the fixes work in general and not only on forms we already know
- Still 0 sends without permission

### Step 3. A Run screen you can follow

**Cause.** There are two run engines. The Run button starts the new one, but the queue page listens to the old one (`WorkspacePage.tsx:165–764`), which nothing starts any more.

| # | Change | Where |
|---|---|---|
| 3.1 | Queue page reads the real run: current job, step, finished count and every open tab | `WorkspacePage.tsx`, `App.tsx` |
| 3.2 | Continue, Skip and Stop on the queue page | `WorkspacePage.tsx` |
| 3.3 | Job statuses refresh by themselves during a run | `App.tsx:349` |
| 3.4 | "Sign in: Now" no longer stays on when sign-in isn't needed | `browser-agent.service.ts:1312`, `run-steps.ts` |
| 3.5 | The card names what is needed. Missing answers: "Answer these" with **Continue**. Finished form: "Check it before it goes" with **I submitted it** | `PlatformAgentStudioPage.tsx:1255` |
| 3.6 | A job marked "Did it go through?" asks you to confirm before Apply can run again, so you don't apply twice | `WorkspacePage.tsx` |
| 3.7 | Remove the old engine's start, resume, skip and stop. Keep its job search and "open login", which are still used | `runner.routes.ts`, `playwright-runner.service.ts`, `client.ts`, `types.ts` |

**Finished when** a 5-job run can be followed and controlled from the queue page, and both pages always show the same state.

### Step 4. Job search

**4A. Understand the request.** The role is only read when the word "jobs", "roles" or "openings" follows it (`:1088`).

| You type | Today | After |
|---|---|---|
| search React Developer in Bengaluru | Software Engineer | React Developer |
| search QA Tester in Delhi | Software Engineer | QA Tester |
| apply to frontend developer jobs in Mumbai | Software Engineer | frontend developer |
| Find me remote product manager jobs | "me remote product manager" | product manager, remote |

If no role is clear, the agent asks instead of using a default.

**4B. Fix each site** (`platform-registry.ts`)

| Site | What happens today, signed out | Fix |
|---|---|---|
| LinkedIn | Good jobs from the queue page | Agent page: search without forcing sign-in first |
| Indeed | Good jobs with a visible browser | Clear message when a hidden browser is blocked |
| Glassdoor | Jobs found, company name missing | Update the company rule |
| Hirist | Address moved, page gives error 404 | New address `hirist.com/search/…`; split title, years and city; read the company |
| IIMJobs | Search address gives error 404 | Find the new address |
| Wellfound | Address for this role gives error 404 | Use their working role addresses, or ask you to sign in |
| Cutshort | Page opens, no job list loads | Use their search box; ask for sign-in if it is needed |
| Weekday | Your search words are never sent | Type the role in their role box |
| Internshala | Site returns unrelated jobs along with good ones | Filter results (4C) |
| YC Work at a Startup | Menu links saved as jobs; site ignores the role | Accept only real job links `/jobs/<number>`; filter (4C) |
| Naukri, Instahyre | Nothing found signed out | Check the page layout again while signed in |
| Foundit | Endless redirects, and the app shows a raw error | Try the current address; show a clear message |
| Company ATS | No search by design | Point to company job boards, which work |

**4C. Same rules for every site**
- One shared search used by both the queue page and the Agent page. Today there are two copies with different results
- Score each result against the role you asked for; drop unrelated ones and say how many were dropped
- No row is saved without a real title, a company and a job link
- Wait for the list to appear instead of a fixed 2.5 seconds
- Every empty result gives the real reason: sign in, CAPTCHA, site changed, or no jobs

**CAPTCHA and hidden browsers.** The agent will not try to get around a CAPTCHA. It opens the page in the live view, you solve it once, and the search continues. This is the best option on your live server too, but some sites may still block it there. I have not tested the live server.

**Finished when**
- 9 or more of the 13 searchable sites return jobs, signed in where needed
- At least 8 of the first 10 results match the role
- 0 menu links saved as jobs

Sites change often, so a small check that reports which site stopped working is part of this step.

### Step 5. Smaller fixes

| # | Problem | Cause | Fix |
|---|---|---|---|
| 5.1 | Current company not read from the resume | "Job title, Company, City" lines are not understood (`resume-parser.service.ts:457`) | Read the common layouts, tested on 10 made-up resumes in PDF, DOCX and TXT |
| 5.2 | Portfolio link not read | Only links starting with `https://` count (`:339`) | Accept `name.dev` style links in the contact lines |
| 5.3 | Mechanical jobs shown to a frontend developer | Job feeds sort by match but never remove poor matches | Use the filter from 4C |
| 5.4 | Dead Stripe link reported as alive | The check gives up after 3 redirects and answers "alive" (`discovery.service.ts:49`) | Follow 5 redirects; a job link that ends on a general careers page counts as closed; otherwise say "not sure" |

### Step 6. Final test with the real services

Needs your key and your sign-in. See part E.

---

## Part D. How it is tested

After **every** step:

1. Type check, build and all automatic tests (85 today, all passing)
2. All 40 practice applications, compared with the last run. If one that passed now fails, the step isn't finished
3. New tests for each fix, written first, so they fail before the fix and pass after it

Extra checks:

| Step | Extra check |
|---|---|
| 1, 2 | 10 real public company forms (Greenhouse, Lever, Ashby) with made-up data. Everything that could send is blocked |
| 3 | 5-job run in the real screens: Continue, Skip, Stop and reload in the middle |
| 4 | One search on every site, with visible and hidden browsers, looking at the first 10 results |
| 5 | 10 made-up resumes and 10 live or dead job links |
| All | Every button on every screen, including the ones not reached this time |

**Targets**

| Measure | Today | Target |
|---|---|---|
| Practice applications passed | 27 of 40 | 38 of 40 |
| Fields filled correctly | 92% | 98% |
| Wrong answers on real forms | At least 5 on 2 of 3 forms | 0 on 10 forms |
| Sends without permission | 0 | 0 |
| Sites with usable search | 3 of 13 signed out (LinkedIn, Indeed, Glassdoor) | 9 of 13 |
| Run visible on the queue page | No | Yes |

**Not promised:** that every form on every website will work. Sites change and some block automation. In those cases the agent stops and tells you what to do.

---

## Part E. Needed from you

| When | What | Why |
|---|---|---|
| Before step 1 | Your OK to start | No code has been changed yet |
| During step 4 | Sign in to the job sites you use, in the app's browser | Some sites show jobs only after sign-in. I never type your passwords |
| Before step 6 | A Claude key saved in the app, and your OK for the cost | Each test application costs a little money |
| Before going live | Your OK to commit and push | Nothing goes to `main` without it |

**Order of work**

1. Correct answers
2. Finish every form
3. Run screen
4. Job search
5. Smaller fixes
6. Final test with real Claude and signed-in sites
7. Commit and push after your OK
