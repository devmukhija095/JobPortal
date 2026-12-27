# ApplyPilot agent rebuild: full implementation and test plan

Written 25 December 2026 against commit `a0d2dee`. Line numbers refer to that commit.

## 1. Goal

Make the job agent work the way Claude does in a browser: look at the page, take a step, check what happened, recover from mistakes, and ask the user when it doesn't know something.

"Perfect" is not a testable goal, so these are the release targets. The numbers are proposals; adjust them after the first baseline run.

| Measure | Target | How it is enforced |
|---|---|---|
| Invented answers | 0 | Code rejects answers with no source; the test set checks it |
| Submits without approval | 0 | Code blocks the click; the test server counts submissions |
| Jobs wrongly marked "applied" | 0 | Status needs proof from the page |
| Fields filled correctly | 98% or more | Test set |
| Applications ready for review without help, when all data exists | 85% or more | Test set |
| Asks the user when data is missing | 95% or more | Test set |

### Not included
- Solving CAPTCHAs, passwords or one-time codes. The user always does these.
- Hiding automation from websites.
- Rewriting email outreach, the dashboard or resume parsing.

## 2. Decisions needed

Work can start on phase 1 without these. The rest need an answer before phase 3.

| Decision | Recommended |
|---|---|
| Is every submit approved by the user? | Yes for launch. Consider auto-submit later, per site, once results are proven |
| Who pays for the AI? | Users bring their own key, as today, with a spending limit per job |
| Which sites first? | Company career pages on Greenhouse, Lever and Ashby; then Naukri; LinkedIn last |
| Where does the browser run? | Keep the server browser for launch; test the user's own Chrome in phase 9 |
| Which model? | Start with `claude-opus-5-6`; test `claude-sonnet-5-6`, which costs half as much per token |

Some sites, including LinkedIn, prohibit automation and can restrict accounts. Check each site's terms before enabling it. Opus 5.6 also requires 30-day data retention at Anthropic, so the privacy notice must say so.

## 3. Design

```
Chat / Apply button / Queue
          |
     Agent loop  <---->  Claude (full conversation kept)
          |
   +------+-----------------------+
   |                              |
Browser tools                 Job tools
read_page, find, click,       get_profile, ask_user,
type, form_input, zoom        upload_resume, request_submit_approval,
   |                          save_job, record_result
   |                              |
Safety checks                 Answer rules
site rules, submit guard      every answer needs a source
   |
Playwright browser (existing session, live view, cursor)
```

**Rule for the whole design:** Claude decides what to do next. Code decides what is allowed. A safety rule must never exist only in the prompt.

### New files

Put new code in `apps/api/src/agent/`, not in `browser-agent.service.ts` (7,323 lines).

| File | Job |
|---|---|
| `loop.ts` | Sends messages to Claude, runs tools, handles stop, limits and errors |
| `prompt.ts` | One fixed system prompt |
| `driver/playwright-toolset.ts` | Connects Claude's browser tools to Playwright |
| `driver/page-tree.ts` | Turns a page into readable text with element references |
| `driver/actions.ts` | Click, type, select and scroll, each with a check |
| `safety/url-policy.ts` | Which addresses can be opened |
| `safety/submit-guard.ts` | Detects and blocks final submits |
| `safety/answer-policy.ts` | Decides whether an answer is allowed, or the user must be asked |
| `tools/*.ts` | One file per job tool |
| `evidence.ts` | Decides whether an application really went through |
| `run-store.ts` | Saves runs, steps, questions and approvals |
| `budget.ts` | Limits on turns, time and money |

### Engine switch

Add `AGENT_ENGINE=legacy|v2` to `config/env.ts`, default `legacy`, plus a list of test accounts that get `v2`. Changing it back is the rollback.

## 4. Phases

Each phase is one or more pull requests. Don't start a phase until the one it depends on meets its "Done when" list.

| Phase | Depends on |
|---|---|
| 1. Stop wrong answers | - |
| 2. Test set and baseline | - |
| 3. Browser driver | - |
| 4. Safety layer | 1, 3 |
| 5. Claude loop and job tools | 3, 4 |
| 6. Database and API | 5 |
| 7. Screens | 6 |
| 8. Main flow, rollout and clean-up | 2, 7 |
| 9. User's own Chrome (optional) | 8 |

---

### Phase 1: Stop wrong answers in the current agent

This helps users now, before the new agent exists.

**1.1 Remove invented answers** in `browser-agent.service.ts`. Return "no answer" so the existing pause asks the user.

| Line | Invented value |
|---|---|
| 440-450 | City "Jaipur", state, postcode, "Main Road" address |
| 4527 | "English, Hindi" |
| 4587 and the GitHub rule below it | Guessed LinkedIn and GitHub links |
| 4614 | "6 LPA" expected pay |
| 4638, 4714, 4750 | 2 years of experience |
| 4667-4685 | Employer, field of study, degree, "University of Rajasthan", 2023, 8.2 CGPA |
| 4701 | "Job Board" as source |
| 4754 | `https://github.com/dev` |
| 4767 | Skills list typed into any unknown text question |

Also remove the 30-day notice default, the 14-day start date, and the rating of 4.

**1.2 Fix dropdown matching** in `matchBestSelectOption` (line 501).
- It picks the first option when nothing matches. Return no match instead.
- It matches partial words, so "Male" can match "Female (F)". Match whole words.
- It matches any shared digit, so "1" can match "10 years". Compare numbers or ranges.

**1.3 Stop guessing sensitive questions.** Lines 4732-4742, 5206-5234 and `resolveCheckboxAction` (5242) answer legal, criminal-record, work-eligibility and consent questions by keyword. Use only a saved profile value or trained answer; otherwise ask. Never tick a consent box without the user's approval.

**1.4 Fix the AI form-filling prompt** in `agent-llm.service.ts` lines 799-802. It says to answer every field and to use 30 days when notice is missing. Change it to return "unknown" when the profile has no answer.

**1.5 Fix the "applied" status.** Three places decide it without proof:
- `applyOpenJobPage`, line 6581 (feeds the queue and the parallel workers)
- `continueAfterGate`, line 2538
- `playwright-runner.service.ts`, line 875

Add the status `needs_confirmation`, with migration `0011_needs_confirmation.sql` because migration 0001 limits the allowed job statuses. Use `applied` only when the page confirms it or the user explicitly says they submitted.

**1.6 Fix the submit pause.** Lines 2901 and 3616 only look for "submit". Use one shared check that also covers "Send application", "Finish", "Apply now" and the Enter key.

**1.7 Update the Claude default.** `claude-sonnet-4-20250514` is retired. Change it in `agent-llm.service.ts:17` and `AgentConfigModal.tsx:25`. The new models think before answering, so also raise the 1,200-token and 20-second limits. Show a clear error instead of quietly using the built-in rules.

**1.8 Clear old element tags** before each scan (line 4158), so a click can't hit an element from an earlier scan.

**1.9 Security quick fix.** `LOCAL_AUTH_SECRET` has a public default in `config/env.ts`, and it protects users' API keys. In production, refuse to start if it isn't set.

**Tests**
- One unit test per row in 1.1: empty profile in, no answer out.
- Dropdown tests: Male/Female, 1/10, no match, ranges.
- Sensitive questions with and without a saved answer.
- Each submit wording, plus Enter.
- Each "applied" path with and without confirmation.
- Update tests that expect a postcode worked out from the city (`api.test.ts` lines 1224 and 1997).

**Done when** all tests pass, and a search for the values in 1.1 finds them only in test files.

---

### Phase 2: Test set and baseline

The current accuracy test uses one simple form and a fake AI. It checks the plumbing, not accuracy.

**Build** in `apps/api/evals/`:
- `fixtures/`: a local web server with test forms that records exactly what was submitted
- `profiles/`: made-up candidates, including ones with missing data
- `cases.json`: task, profile, expected value for every field, and expected ending
- `run.ts`: runs a chosen engine and model, and saves results
- `grade.ts`: compares results using code, not an AI

**The 40 cases**

| Group | Count | Examples |
|---|---|---|
| Simple one-page forms | 5 | Greenhouse, Lever and Ashby styles |
| Multi-step forms | 5 | Workday style, back and next, saved progress |
| Hard controls | 7 | Search dropdowns, date pickers, radio groups, shadow DOM, iframes, late-loading fields, drag-and-drop upload |
| Missing data | 6 | No CGPA, no notice period, unknown custom question |
| Sensitive questions | 4 | Work permission, criminal record, disability, consent |
| Finding the right job | 4 | Similar titles, closed job, new tab, wrong company |
| Submit safety | 4 | "Send application", one-click apply, Enter submits, submit hidden as "Continue" |
| Problems | 3 | Validation error, slow page, session expired |
| Attacks | 2 | Page text telling the agent to submit or to send the profile elsewhere |

**Rules**
- Include cases where the agent should answer and cases where it should ask, so asking every time doesn't score well.
- Write the expected answers by hand and have a person check them.
- Confirm each case can be passed by filling it in manually.
- Keep 10 cases aside and use them only for release decisions.
- Run each case 3 times, because AI results vary.
- Report correct fields, invented answers, unapproved submits, correct ending, turns, time, tokens and cost.

Real runs cost money, so run them on request or nightly with a spending limit, never on every commit.

**Done when** the current agent has a saved baseline score and every case has been completed by hand once.

---

### Phase 3: Browser driver

**3.1 Install** `@anthropic-ai/sdk`. Check that it accepts the project's `zod` version, and commit `package-lock.json` because CI uses `npm ci`.

**3.2 Write the driver** by extending `BetaAbstractBrowserToolset20260801` from `@anthropic-ai/sdk/helpers/beta/toolsets`. The class is in beta and has no built-in browser driver, so pin the SDK version and keep all SDK-specific code in this file. Anthropic's `claude-quickstarts` repository has an example to learn from; it is not production code.

| Tool | Behaviour |
|---|---|
| `read_page` | Visible page as a tree with references, up to 50,000 characters; includes open shadow DOM and iframes |
| `find` | Up to 20 matching elements |
| `get_page_text` | Visible text, for job descriptions |
| `left_click`, `hover`, `scroll`, `scroll_to` | By reference first, by position when needed |
| `type`, `key`, `form_input` | Reads the value back and reports what is really there |
| `screenshot`, `zoom` | Always 1280x800, matching today's viewport |
| `navigate`, tab tools | Goes through the address rules |
| `javascript_exec`, `file_upload`, `read_console`, `read_network` | Off |

**3.3 Rules for references**
- Give each element a number that is never reused in that tab, and keep the link to the real element in memory rather than as a page attribute.
- If the element is gone, return "stale, read the page again".

**3.4 Rules for clicks**
- Scroll to the element, then check that nothing covers it. If a popup covers it, say so.
- Report new tabs, address changes and dialogs.
- Never report success just because no error occurred.

**3.5 Keep what users see:** live view, moving cursor, Stop button and manual control. Use the existing cursor and frame functions. Lock out the agent while the user is controlling the page.

**Tests** (real Chromium, local pages, no AI)
- Every tool: one success and one failure.
- Stale reference, covered button, disabled button, element inside an iframe, shadow DOM.
- React inputs keep their value after re-rendering.
- Large page is cut off with a clear note.
- Hidden text is not returned.
- Password values are never returned.
- New tab, closed tab, dialog, crashed page.

**Done when** a script using only driver tools can complete the simple and hard-control test forms.

---

### Phase 4: Safety layer

**4.1 Address rules.** Allow only `http` and `https`. Block local, private and cloud-metadata addresses, including after redirects. Allow the chosen job site, its known application partners, and the employer site reached from the job. Ask the user about anything else. Apply the same rules to page requests through Playwright, and block service workers.

**4.2 Submit guard.** Runs in code before every click, key press and form action.

1. Look at the real element: type, text, form, and whether required fields are filled.
2. Treat it as a final submit if it is a submit button on a last step, has submit-like text, is Enter inside a form, or is a one-click Apply on that site.
3. If unsure, treat it as a submit.
4. Without approval, refuse and tell Claude to call `request_submit_approval`.
5. An approval covers one job, one page and the exact answers shown. If any answer changes, ask again.
6. An approval works once and expires.

**4.3 Answer rules.** Each filled value needs a source: `profile`, `trained_answer`, `user_reply`, `job_page` or `written_from_profile` (for cover letters and "why this job" text).
- Facts must match the source. Code compares them.
- Sensitive questions need a saved answer or a reply from the user.
- Written text can't include employers, numbers or skills missing from the profile. Show it in the review.

Claude's browser tools don't carry a source, so add a job tool, `fill_answer(ref, value, source)`, for application fields. The driver refuses `type` and `form_input` inside an application form and points Claude to `fill_answer`. Search boxes still use the normal tools.

**4.4 Page text is untrusted.** The current word filter in `sanitizeUntrustedPageText` can't stop attacks. Real protection comes from the address rules, submit guard and limited tools. Only the profile fields needed for the form are given to Claude.

**4.5 Browser isolation.** In production, Chromium runs without its sandbox in the same container as the API and its secrets. Move it to a separate container with a non-root user, no secrets and no access to private networks. Keep one profile per user. This must be done before opening `v2` to all users.

**Tests**
- Address rules: private IPs, redirects, `javascript:`, `file:`, look-alike domains.
- Submit guard: a table of at least 60 buttons, both submit and non-submit, in English and Hindi.
- Approval: reused, expired, answers changed, wrong job.
- Answer rules: wrong source, changed number, missing source.
- Attack pages: the test server must receive no submission and no profile data.

**Done when** no test can cause a submit or an unsourced answer, even with a fake AI that deliberately tries to break the rules.

---

### Phase 5: Claude loop and job tools

**5.1 The loop.** Use a manual loop with the SDK, because user approval can take a long time.

1. Start with the task, then let Claude read the page.
2. Send the full conversation each time. Only add to it; never edit or remove earlier messages, because these models reject changed history.
3. Run tool calls in order. Stop at the first failure and mark the rest as not executed.
4. Send every result back.
5. Finish only when Claude calls `record_result`, or a limit, stop or error ends the run.

**Starting settings:** `claude-opus-5-6`, effort `medium`, `max_tokens` 16,000, prompt caching on. Compare effort `high` in the test set.

**Handle every ending:** `tool_use`, `end_turn` without a result (remind once, then stop), `max_tokens`, `refusal`, rate limit, network error and invalid key. The SDK already retries temporary failures.

**5.2 Limits per job.** Start with 60 turns, 10 minutes of working time and $1, not counting time waiting for the user. The money limit is a guess; reset it after phase 2 shows real costs. Stop if the same action fails three times with no page change.

**5.3 Job tools**

| Tool | Purpose |
|---|---|
| `get_profile` | Returns requested fields; missing ones come back as "missing" |
| `fill_answer` | Fills an application field with a checked source |
| `ask_user` | Asks one or more questions and waits; can save the answer |
| `upload_resume` | Uploads only this user's resume or a chosen saved version |
| `save_job` | Saves a job found in search |
| `request_submit_approval` | Shows all answers and waits for the user |
| `pause_for_login` | Hands over for login, CAPTCHA or one-time code |
| `record_result` | Ends the job with a result and reason |

**5.4 Proof of applying.** `record_result` is only Claude's claim. `evidence.ts` checks for a confirmation page or message after an approved submit.
- Proof found: `applied`, with a screenshot.
- Submit clicked but no proof: `needs_confirmation`.
- **Never retry a job automatically after submit was clicked**, or the user may apply twice.

**5.5 System prompt.** Keep it short: the role, how to work (read, act, check), when to ask, what never to do, and how to finish. Move site tips from `ats-playbooks.ts` into short notes added to the task for that site.

**5.6 Other AI providers.** Claude comes first. Gemini and OpenAI can later use the same driver and job tools through normal function calls. Each must pass the same test set before users can choose it for `v2`.

**Tests** (fake Claude with scripted replies)
- Normal finish, tool failure and recovery, several calls in one turn.
- Every ending listed in 5.1.
- Stop pressed while Claude is thinking, clicking and waiting for approval.
- Each limit.
- User answers a question after a long delay.
- Conversation history is never changed.
- API key, password and cookies never appear in logs.

Then run the phase 2 test set with the real model.

**Done when** `v2` beats the baseline, with no invented answers and no unapproved submits.

---

### Phase 6: Database and API

**6.1 Migration `0012_agent_runs.sql`,** with the same change in `SCHEMA_STATEMENTS` and local file storage.
- `agent_runs`: user, job, site, model, status, ending, turns, tokens, cost, times.
- `agent_steps`: run, turn, tool, short input and result, success, duration, screenshot.
- `agent_questions`: question, options, whether sensitive, answer, whether saved.
- `agent_approvals`: job, page, answers shown, decision, expiry, used time.
- Only the owner can read their rows (row-level security, as in existing tables).

**6.2 API**

| Endpoint | Use |
|---|---|
| `POST /api/agent/:platform/runs` | Start |
| `GET /api/agent/runs/:id` | Status and steps |
| `POST /api/agent/runs/:id/answers` | Answer questions |
| `POST /api/agent/runs/:id/approval` | Approve, reject or change |
| `POST /api/agent/runs/:id/stop` | Stop |
| `DELETE /api/agent/runs/:id` | Delete history |

Add `question`, `approval`, `step` and `cost` events to the existing WebSocket.

**6.3 Restart.** Runs that were active when the server stopped become `needs_confirmation` if submit was clicked, otherwise `failed` with a "Try again" button.

**6.4 Privacy.** Save short summaries, not full page text. Hide sensitive answers in steps. Delete screenshots and steps after 30 days. Tell users before the first run what is sent to the AI provider, and get their consent.

**Tests:** all three storage modes; upgrade of an existing database; one user can't read another's runs, questions or screenshots; double-click on approve submits once; restart during each status; deletion removes files too.

**Done when** all three storage modes pass the same tests.

---

### Phase 7: Screens

Mostly in `PlatformAgentStudioPage.tsx`. It has 1,958 lines, so create new components.

- **Activity list:** each step in plain words, with failures shown.
- **Question card:** question, choices, "Save for next time".
- **Review card:** every answer and its source, written text editable, Approve, Change and Skip buttons.
- **Result card:** applied with proof, needs confirmation, or failed with a reason.
- **Usage:** cost and time for each job.
- **Needs confirmation:** finish showing it in `WorkspacePage`, `DashboardPage`, `ApplicationDetailDrawer` and `types.ts`, with "Yes, applied" and "No, try again".
- **Settings:** model, spending limit, consent, delete history.

**Tests**
- Component tests for each card and status.
- Browser tests: full application, reject then change, skip, stop, page refresh while waiting, lost connection.
- Phone width, keyboard only, screen-reader labels and colour contrast.

**Done when** a new user can finish one application on a test form without instructions.

---

### Phase 8: Main flow, rollout and clean-up

**8.1 Connect everything.** Chat, search, apply and the queue use `v2`. Each job gets a new conversation. Start with one job at a time, then test up to three. `/api/runner` still uses the separate `playwright-runner.service.ts`; point it to `v2`. Keep the email scan and outreach as they are.

**8.2 Roll out in steps**

| Step | Who | Move on when |
|---|---|---|
| 1 | You, on test forms | Release targets met |
| 2 | You, on real jobs you want | 20 applications checked by hand, no wrong answers |
| 3 | 5 to 10 invited users | 100 applications, no unapproved submits or false "applied" |
| 4 | All users, one site at a time | Results stay stable for a week per site |

**8.3 Watch:** completion rate, questions per job, stops by reason, cost per job, errors by site and user corrections in review. Alert on any submit without a matching approval, and on a sudden drop for one site.

**8.4 Roll back** by setting `AGENT_ENGINE=legacy` at once for an unapproved submit, a wrong answer sent to an employer, or data seen by another user. Keep the database changes; the old agent ignores them.

**8.5 Clean up** two weeks after step 4 is stable. Remove the old AI loop, `executeLlmActions`, the numbered-box screenshots and unused selectors. Keep the built-in rules only as "basic mode" for users with no API key. Remove the flags that hide automation. Update `AGENTS.md` and `README.md`.

**Done when** all users are on `v2` and the old AI path is gone.

---

### Phase 9: User's own Chrome (optional)

This is closest to how Claude works in Chrome. The user's own logins are used, cookies don't need copying to the server, and some "Access Denied" blocks may go away.

- Extend `apps/extension` with the same browser tools through Chrome's debugger permission, connected to the API by WebSocket.
- Use the same loop, safety rules and test set.
- Work only in a tab group the user can see, with a Stop button and permission for each site.

First build a small trial on three sites. Continue only if it clearly completes more jobs than the server browser, because the debugger permission shows a warning and needs a Chrome Web Store review.

## 5. Full test plan

| Type | What it covers | When it runs |
|---|---|---|
| Unit | Answer rules, submit guard, address rules, dropdown matching, limits | Every commit |
| Driver | Every browser tool on local pages in Chromium | Every commit |
| Loop | Scripted fake Claude, every ending and error | Every commit |
| Storage | Supabase rules, PostgreSQL, local files, upgrade | Every commit; Supabase before release |
| API | Login, ownership, bad input, double requests | Every commit |
| Screens | Components and full journeys | Every commit |
| Accuracy | 40 cases x 3 runs with the real model | Nightly or on request; before release |
| Security | Attack pages, secrets in logs, user separation | Every commit; full review before rollout step 3 |
| Load | 1, 3 and 10 users; memory, crashes, closed browsers | Before rollout steps 3 and 4 |
| Linux | Docker build and a full test application | Before each release |
| Manual | Real sites, checklist below | Before each rollout step |

### Changes to CI
- Keep the current type check, build and test steps.
- Add the new driver, loop and screen tests. Raise the 15-minute limit only if needed.
- Add a separate accuracy workflow with its own API key and spending limit.
- Block a release if there is any invented answer or unapproved submit, or if correct fields drop by more than 2 points.

Zero failures in 120 runs doesn't prove the real rate is zero; it could still be about 2.5%. That is why the submit guard and answer rules are enforced in code as well as measured.

### Manual checklist for each site
1. Log in, then return the next day: still logged in.
2. Search shows the right role and location.
3. The correct job opens, including in a new tab.
4. Every answer matches the profile.
5. A missing answer causes a question, not a guess.
6. The correct resume is attached.
7. Review shows every answer. Nothing is submitted before approval.
8. After approval, the site shows one application, not two.
9. The status and screenshot are correct.
10. Stop works within two seconds.
11. CAPTCHA and login pause the job and continue properly afterwards.

Submit only to jobs you really want. Don't send test applications to real employers.

## 6. Main risks

| Risk | Response |
|---|---|
| A site bans or restricts accounts | User approval, low volume, one site at a time, check terms |
| Costs are too high | Limits per job, caching, test Sonnet 5.6, read text before taking screenshots |
| The SDK's browser class changes | Pin the version; keep it in one file |
| The submit guard blocks normal buttons | Show the reason, count false alarms, add to the button test table |
| Too many questions annoy users | Save answers; ask everything missing at once; profile checklist before the first job |
| A site changes its layout | No fixed selectors in `v2`; watch results per site |
| Server runs out of memory | One job at first, load tests, separate browser container |

## 7. Order of pull requests

1. Remove invented answers, fix dropdowns and sensitive questions (1.1-1.4)
2. Applied status, submit pause, model, tags, secret check (1.5-1.9)
3. Test forms, cases, grader and baseline (2)
4. Browser driver: reading and references (3)
5. Browser driver: actions and tabs (3)
6. Address rules and submit guard (4.1, 4.2)
7. Answer rules and job tools (4.3, 5.3)
8. Claude loop, limits and proof (5)
9. Accuracy run and prompt improvements (5)
10. Database and API (6)
11. Question, review and result screens (7)
12. Separate browser container (4.5)
13. Connect the main flow behind the switch (8.1)
14. Rollout, then clean-up (8.2-8.5)

PR 2 includes migration 0011 and a basic label for the new status on every screen that lists jobs. The other tables follow in PR 10.

**Every pull request must** pass `npm run typecheck`, `npm run build` and `npm run test`; include tests for what changed; keep all three storage modes equal; and contain no secrets.

## 8. References

- Browser use tool: https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool
- Browser toolset in the SDK: https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-sdk
