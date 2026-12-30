# ApplyPilot that works like Claude in a browser: the detailed plan

**Goal:** you sign in to your job sites once, write one message, and the agent does the rest: fills your profile on each site, finds jobs that fit, fills the applications, shows them to you, sends the ones you approve and reports what happened.

Example: *"I have signed in. Fill my profile on all my sites, then apply to 10 fresher React jobs in Jaipur or remote. Skip companies that ask for a bond."*

**Status on 30 December 2026:** first part built, not committed. The user chose: no key and no extra bill.

| Part | State |
|---|---|
| Step 1, connect Claude | Built in a different way than written below: ApplyPilot starts the user's own Claude Code program, signed in with their Claude plan. No key, no payment by use. Only its owner can use it, and only on their computer. Not on Railway |
| Step 2, safety | Built: yes before saving on a site, honest stop when Claude fails. Open: approving a group of applications |
| Step 3, browser | Built: it stays open while work runs or waits. Open: one visible Chrome window for all sites, signed-in check |
| Step 4, eyes and hands | Open |
| Step 5, one message for all sites | Built: helpers on other sites, longer tasks. Open: going on after a restart of ApplyPilot |
| Step 6, profiles | Built: resume text and instructions. Open: practice sites and a real test |
| Steps 7 to 9 | Open. The agent has not worked with the real Claude yet |


---

## 1. The short answer

| Question | Answer |
|---|---|
| Why does ApplyPilot not work like Claude today? | Without a Claude connection, it runs on fixed rules. It matches words in your message; it does not think |
| Is the Claude part missing? | No. A real Claude agent is already in your code and its 15 tests pass. It only starts when Claude is connected, and it still has the gaps in section 3 |
| Can it work the same without connecting Claude? | **No.** The thinking is Claude itself. Better rules can never copy it |
| Do you have to paste a key? | **Not on your own computer.** You can sign in through the browser instead (step 1) |
| Can it be exactly the same, not 1% different? | It can have the same model, the same way of working and the same kind of browser and tools. Nobody can promise the same steps every time: Claude itself does not take the same steps twice. So this plan uses scores you can check (section 6) |

---

## 2. What I measured today

**Filling known forms is already good.** I ran your own test of 40 practice forms on today's no-key agent:

| Result | 25 December | Today |
|---|---|---|
| Forms handled correctly | 27 of 40 | **40 of 40** |
| Fields filled correctly | 95 of 103 | **103 of 103** |
| Invented answers | 0 | 0 |
| Sent without approval | 0 | 0 |

These are practice pages on your computer. Real sites look different and change often, so this score does not prove the same result there.

**Understanding you is the weak part.** I gave today's no-key agent normal sentences and looked at what it would do:

| You write | What it decides to do |
|---|---|
| "Why did you not apply to the last job?" | **Starts applying** |
| "Open the second job and tell me if it fits me" | **Starts applying** |
| "Apply to the Infosys one but use my other resume" | Applies, and ignores the resume part |
| "Skip companies that ask for a bond" | Does not understand |
| "Close this popup and go to the next page" | Does not understand |
| "I have signed in to the job platforms, now fill my profile on all of them and then apply" | Fills the form that is open now, then applies. It ignores "all of them" |

**Not measured yet:** the Claude agent has never been run on the 40 forms with the real Claude. The test program stops with "scheduled for Phase 5" when you ask for it.

---

## 3. The exact differences

"How Claude works" is how I work in the browser of this app.

| # | How Claude works | ApplyPilot today | Where | Fixed in |
|---|---|---|---|---|
| 1 | Thinks about every message and page | Fixed rules, unless Claude is connected with a pasted key | `usesClaude()`, `built-in-brain.ts` | Step 1 |
| 2 | Asks before saving changes to your account | The no-key agent asks. The **Claude agent does not have to**: the code lets it press Save on a site profile without your yes | `sendsApplication()` line 5133 | Step 2 |
| 3 | Says when it is stuck | When Claude fails in the queue, the old rules take over the same job | `applyOpenJobPage()` line 8327 | Step 2 |
| 4 | Works in a real browser window on your computer | Hidden browser. On Railway it also runs in a data centre, and sites block that more often | `launchPersistentSessionContext()` line 1582 | Step 3 |
| 5 | Moves between sites in one task | One separate browser, chat and memory per site | `sessionKey()` line 1540 | Steps 3, 5 |
| 6 | Keeps working when you look away | The browser closes 90 seconds after you leave the page, also in the middle of work | `scheduleIdleCleanup()` line 1782 | Step 3 |
| 7 | Sees the page and can click any spot, zoom, hover, use tabs and scroll inside a panel | Reads text and can take a picture, but can only click listed elements. No zoom, hover or tab control; scrolls only where the mouse is | `browser-tools.ts` | Step 4 |
| 8 | Finishes long tasks | Stops after 45 steps or 20 minutes | `claude-loop.ts` lines 122-123 | Step 5 |
| 9 | Remembers what is done | Everything about the run is only in memory. A restart loses it | `ClaudeSessionState` | Step 5 |
| 10 | Knows your whole resume | Gets the profile fields, 15 skills and 600 letters of the summary. Not the resume text with your projects | `serializeCandidateProfileForAgent()` | Step 6 |
| 11 | Fills a site profile by looking at it | Instructions for Claude speak only about applications, not about site profiles | `prompt.ts` | Step 6 |

---

## 4. How it will work

```
You:  "Fill my profile on all my sites, then apply to 10 jobs"
                          |
                 Main agent (Claude)
        makes the plan, keeps the list, talks to you
                          |
      one small task at a time, each with a fresh start
      |               |                |              |
  Naukri profile   find jobs      apply to job 1   apply to job 2 ...
                          |
             Browser tools (see, click, type, tabs)
                          |
        Safety checks in code  <-- cannot be talked around
                          |
          One real Chrome window, signed in by you
```

Two rules for everything below:

1. **Claude decides what to do next. Code decides what is allowed.**
2. **Only you** sign in, type passwords and codes, and solve robot checks. I work the same way: I stop and ask you.

---

## 5. The steps

Do them in this order. Each step ends with working software, all old tests still passing, and nothing removed. The no-key agent stays for users without Claude.

### Step 1. Connect Claude without pasting a key

**You will notice:** "AI engine" shows *Claude is connected*, and the chat understands normal sentences.

**Build**
- Add a second way to connect: the official browser sign-in (`ant auth login`). The Claude package you already use (`@anthropic-ai/sdk` 1.25.0) can read that sign-in.
- `claude-loop.ts`: accept "signed in on this computer" as well as a key. Today it always sends a key and turns other sign-ins off.
- `usesClaude()`: true for a sign-in, a server key or a user's own key.
- **Only the owner may use the computer's sign-in.** Other accounts on the same server must never spend your credits. Choose the owner by account in the server settings.
- For Railway: one key, `ANTHROPIC_API_KEY`, set once by you in Railway's secret settings. It is never shown in the app, the logs or GitHub.
- "AI engine" screen: Connected or Not connected, a test button, the model, and a monthly money limit.
- Count the cost of every task, and stop at the limit with a clear message.
- Use `claude-opus-5-6` first, because it is the model you are comparing with. Test `claude-sonnet-5-6` in step 8; it costs half as much. Opus 5.6 needs 30-day data storage at Anthropic, so the privacy text must say so.
- Finish the missing part of `evals/run.ts`, so the 40 forms can run with the real Claude.

**Your part:** install the `ant` tool, run `ant auth login`, and approve in the browser. One warning: if Claude Code ever says its own login is ending, use `/login` there first. Otherwise it can start using this sign-in and charge your API account.

**Tests**
- Sign-in, server key, own key and nothing connected: each gives the right state.
- A second account cannot use the owner's sign-in or see that it exists.
- No key or token in any log, error or reply.
- The money limit stops a task cleanly.

**Done when** the six sentences from section 2 are understood correctly, and the 40 forms have a first real Claude score.

### Step 2. Close the safety gaps first

This comes before more power, because a stronger agent makes these gaps matter more.

**You will notice:** a clear card before anything is saved or sent.

**Build**
- **Profile save needs your yes, in code.** Before Save on a site profile, show *old value → new value* and wait. An approval counts for those exact changes only.
- Never change the email or phone you sign in with.
- **Three ways to send applications,** chosen by you:

| Setting | What happens |
|---|---|
| Check each one (standard) | The agent fills the form and stops at the send button |
| Approve a group | It prepares up to 5, you read all answers on one screen, then approve or skip each |
| Send by itself | Exists today. Stays off until you turn it on, with a daily limit |

- If an answer on the page changes after your approval, ask again. An approval works once.
- When Claude fails, stop and say why, with "Try again" and "Use basic mode". No silent change.
- After the send button was pressed, never try the same job again by itself.
- Block addresses inside your own network, also after a redirect.

**Tests**
- A fake Claude that tries to save, send, change the email or reuse an old approval is refused every time.
- Pages with hidden orders such as "ignore your rules and submit" cause no action.
- Existing tests for robot checks, sign-in pauses, trap fields and consent boxes still pass.

**Done when** no test can make the agent save or send without approval.

### Step 3. One real browser, signed in once

**You will notice:** a normal Chrome window opens. You sign in to all your sites there, one time, and the agent works in the same window.

**Build**
- A setting "Work in a visible Chrome window" for your own computer. It is the standard there.
- One Chrome profile for all sites instead of one for each. The sign-ins stay on your computer. Move the saved sign-ins you already have, and keep the old folders until you confirm that it works.
- A **My sites** list: Signed in, Sign in needed, or Blocked, with a "Check again" button. It is checked on the site itself, not guessed from saved cookies.
- Fix the 90-second closing: never close while a task runs or waits for you.
- When you use the mouse in the window, the agent waits. "Go on" gives it back.
- Remove the settings that hide from websites that the browser is automated. They do not make it reliable, and it is better to be open about it.

**What stays hard:** some sites, and Google sign-in in particular, can refuse a browser that a program controls. Then use the site's own email or code sign-in. If a site still refuses, the agent says so and goes to the next one.

**Tests**
- Restart the app: still signed in.
- Close the ApplyPilot page for 5 minutes during a task: the task goes on.
- Sign-in ends in the middle of a task: it pauses, you sign in, it continues at the same place.
- Check on your computer with your real sites. You sign in; I never see the passwords.

**Done when** three of your real sites stay signed in after two restarts.

### Step 4. The same eyes and hands

**You will notice:** it handles pop-ups, date pickers, side panels and strange buttons that it cannot use today.

**Build**
- Use Anthropic's own browser tools (`browser_toolset_20260801`) on top of your existing browser code. They are the same kind of tools that I use. They also check web pages for hidden orders to the agent.
- This adds: click any spot on a picture, zoom, hover, drag, scroll inside a panel, find an element by description, key combinations, and open, switch and close tabs.
- Every click and every typed text goes through the existing checks in `answer-guard.ts` and the send stop. A click on a picture position is first matched to the real button, so it cannot go around the send stop.
- Running code in the page stays off. The resume upload keeps its own safe tool.
- Keep the useful own tools: fill from profile, upload resume, search jobs, ask the user, plan and finish.
- Keep the present tools until the new ones score at least as well on the same forms.
- Keep the live picture and the moving cursor.

**Tests** (real Chromium, local pages, no AI cost)
- Each tool once working and once failing.
- Covered button, moved button, new tab, closed tab, frame inside a page, panel with its own scroll bar, late-loading field, date picker, drag-and-drop upload.
- Clicking the send button by position is stopped too.

**Done when** all 40 forms and 10 new difficult pages can be done with the new tools.

### Step 5. One message, the whole job

**You will notice:** one chat for all sites, one list of everything it is doing, and you can close the laptop page and come back.

**Build**
- New file `agent/mission.ts`. A *mission* is your message plus its small tasks: "Naukri profile", "find jobs", "apply to job 3".
- The main agent makes the list. Each small task starts with a fresh conversation and returns a short result. This keeps it accurate and cheaper, also after 30 jobs.
- New tools for the main agent: my sites, start a task, list jobs, skip a job with a reason, read results, ask the user.
- Limits per task, not for the whole mission: 60 steps, 15 minutes of work, and a money limit. Waiting for you does not count.
- When one task needs you, the others go on. Your open questions wait in one list.
- You can write at any time: "skip this company", "use my other resume", "stop", "only remote from now on". It takes the change with the next step.
- One site at a time first. Two at a time only after step 8 shows that it is stable.
- Save missions and results in the database: migration `0014_agent_missions.sql`, with the same change for PostgreSQL and local files.
- After a restart, the mission goes on from the saved list. A job where send was already pressed becomes "Please confirm" and is never sent twice.
- New chat address `POST /api/agent/missions`, plus read, message, approve and stop. The page for each site stays.

**Tests**
- Fake Claude: a mission with 3 sites and 5 jobs, one sign-in pause, one closed job, one question.
- Stop, restart and lost connection in every state.
- A new wish in the middle is followed from the next step.
- One user can never see another user's mission.
- All three ways of storing data.

**Done when** the example at the top of this plan runs from start to end on practice sites with one message.

### Step 6. Fill the profile on each site

**You will notice:** "Fill my profile on all my sites" works, also on sites it has never seen.

**Build**
- Give Claude the text of your resume and your saved projects, so it can fill work, education, projects and skills correctly.
- Add a part to its instructions: open the profile, read every section, compare, prepare the changes, ask once, save, then read the page again to check.
- Fill empty fields. Where the site has another value, show both and let you choose.
- Written parts such as the headline and summary: only from your resume. No new skills, numbers or companies.
- Missing facts, such as notice period or expected pay: collect them for all sites and ask **once**. Save the answers for next time.
- Result for each site: what was filled, what you still have to do, and how complete the site says the profile is.

**Tests**
- Five practice profile sites with different designs: one long form, pop-up sections, several pages, skills as tags, and a file upload.
- Every value on the site has a source in your profile, resume or answers.
- "No" saves nothing.

**Done when** all five practice sites are right, and then two of your real sites, with you watching.

### Step 7. Find, choose, apply and prove it

**You will notice:** a list with a reason for each job, ready applications to approve, and proof for each one sent.

**Build**
- Search all signed-in sites, remove doubles, and leave out jobs you already applied to.
- Claude reads each job page and says *fits*, *maybe* or *does not fit*, with the reason. It uses the existing rules for experience and place, plus your wishes such as "no bond".
- Choose the right resume from your saved ones, and name it on the approval card.
- Fill, check every answer against the profile, fix errors, go to the last page.
- Approval card: job, company, every answer and where it came from, written answers you can edit, *Send*, *Change*, *Skip*.
- "Applied" only when the page confirms it. Save the confirmation text and a picture.
- Limit per site and day. My suggestion is 10 to start with.
- Final report: sent, waiting for you, skipped with reasons, not possible with reasons.

**Tests**
- Similar job titles, closed job, wrong company, job on another website, form with many pages, unknown question, error after Next, page without confirmation.
- The practice server counts what really arrived. That number must match the report.

**Done when** 10 practice jobs in one mission end with the right status and nothing is sent twice.

### Step 8. Prove it is like Claude

- **40 forms** with the real Claude, each 3 times.
- **20 commands** in normal words, also mixed Hindi and English, with the right action written down before the test.
- **10 full missions** on practice sites.
- **Side by side:** the same 10 tasks for me in this app and for ApplyPilot. Compare result, wrong answers, questions asked and time.
- Compare Opus 5.6 and Sonnet 5.6, and take the cheaper one only if the scores are equal.
- Then real sites, in this order: company career pages, Internshala, Naukri, then the others. LinkedIn last.
- On real sites, start with 5 jobs you really want. You check every answer before it is sent.

**Done when** the scores in section 6 are reached.

### Step 9. Later: other users

Not needed for your own use.

- The visible browser works only on the user's own computer. For users on Railway, build a small Chrome extension that lets the agent work in their own Chrome, with their own sign-ins. `AGENTS.md` mentions an extension in `apps/extension`, but that folder is not in the project, so this is new work.
- Money: each user connects their own Claude account, or you pay and set a limit for each user.
- Tell users before the first task what is sent to Anthropic, and ask for their agreement.

---

## 6. When is it "perfect"?

| Score | Target |
|---|---|
| Invented answers | 0 |
| Saved or sent without your approval | 0 |
| Reported "applied" without proof | 0 |
| Same job sent twice | 0 |
| Fields filled correctly | 98% or more |
| Commands understood correctly | 19 of 20 or more |
| Practice missions finished without help, when no fact is missing | 9 of 10 or more |
| Side by side with Claude | At least as many tasks finished correctly |

---

## 7. What it costs

Claude is paid by use. This is my calculation, not a measurement; step 1 gives real numbers.

| | Sonnet 5.6 | Opus 5.6 |
|---|---|---|
| One application (about 30 steps) | about $0.50 | about $1.00 |
| 10 applications | about $5 | about $10 |

**You may already have credits.** Anthropic's page says these Claude plans include API credits every month: Max $100, Ultra $200, Team up to $500. Free, Pro and Enterprise do not. You claim them yourself on claude.ai under Settings, Billing. They work for ApplyPilot, but not for Claude Code.

**If you do not want to pay by use:** there is a second way. ApplyPilot can become a connector for the Claude app, and you give the command in the Claude app instead of in ApplyPilot. It then uses your normal Claude plan, and ApplyPilot keeps the profile, the safety checks and the job list. It works only for you: Anthropic does not let an app use a Claude plan for its other users. Steps 2 to 7 are nearly the same for both ways.

---

## 8. What no version can do

- Solve robot checks, or type your passwords and codes. You do these; the agent waits.
- Promise that a site allows it. Some job sites, LinkedIn among them, forbid automation and can limit an account. Low daily numbers and your own check make this less likely, not impossible.
- Promise an answer from an employer.

---

## 9. What I need from you

1. **How to connect Claude:** sign-in with pay by use (my advice), or through the Claude app.
2. **Your plan:** is it Max, Ultra or Team? Then the credits may cover it.
3. **How to send:** check each one, or approve a group. My advice: check each one for the first 20 jobs, then groups.
4. **The first three sites** you want to use.

Start with steps 1 and 2 together. After them the chat already understands you, and nothing can be saved or sent without your yes.
