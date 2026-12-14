# Auto-runs as a glance: plan, spec and kickoff

- Date: 2026-12-13
- Author: Claude Code (Opus 5.5), from a brainstorm with Luka
- Status: being built. Slices 1 (honest endings), 2 (it runs by itself), 3 (the card) and 4 (the job page) are done; slice 5 (remove and prove) is open. The kickoff for slice 5 is at the end. Decisions: [ADR 0065](../adr/0065-auto-runs-glance.md)
- Replaces: `2026-12-13-auto-run-seat-order-control.md` (seats are no longer a control)

**Acceptance test.** Today, when I add something to fix, I have to press Start, read five screens and guess whether "No change" means done, wrong or stuck. After this change, I can type one line, put the phone away, and later see in one look what was fixed and what needs me.

## Pictures (the target)

| File | Shows |
|---|---|
| [b.png](2026-12-13-auto-runs-glance/b.png) | The card on the Mac and the iPhone |
| [states.png](2026-12-13-auto-runs-glance/states.png) | Two jobs, a day unfolded, nothing running, waiting, paused, the agent pick |
| [job.png](2026-12-13-auto-runs-glance/job.png) | The page of a finished job |
| [jobs.png](2026-12-13-auto-runs-glance/jobs.png) | The same page when it runs, needs Luka, or was already fixed |
| [mockup.html](2026-12-13-auto-runs-glance/mockup.html) | The source, with exact sizes: open with `?v=b`, `states`, `job` or `jobs` |

The colours in the mockup are the hub's dark tokens. Build with the real tokens from `apps/web/src/styles.css`, in light and dark. The texts are samples. `?v=a` and `?v=c` are looks Luka turned down.

## The card

- **Where:** a popover under the pill on the Mac (372 px wide), a bottom sheet as tall as its content on the iPhone. The thread behind stays usable on the Mac, with no scrim.
- **Order, top to bottom:** the running job (large), other running jobs (one line each), Needs you, "N fixed today", "N fixed yesterday", the input. A part with nothing in it is not drawn.
- **Large job:** agent icon and real model name, elapsed time, short title, one line on what it does now, three steps (Build, Check, Merge). The seven internal phases map onto these three. The first job stays on top until it ends, so nothing jumps.
- **Needs you:** amber dot, short title, one line why, one button. At most two rows, then "N more need you".
- **A day** unfolds in place, one day at a time, one line per job: what is better now, agent icon, time. It never shows a button.
- **Input:** "What should be fixed?", grows with the text, Return adds. The job appears at the top at once, before the server answers, and says so with a retry if the server refuses.
- **Pill:** "1 building", "Needs you" in amber, "3 fixed today", "Paused" or just the icon. One state, in that order of weight: needs you, building, paused, fixed.
- **Never on the card:** finding numbers, A1 or A3, emails, tokens, budgets, diff sizes, file counts, commit ids, PR numbers, seats, the cap.
- **Limits a test can check:** at rest with one running job and one that needs Luka, at most 60 words, at most 8 things to press, no scrolling at 390 x 844 and at 1440 x 900.

## The job page

It is the run's existing thread with a result block on top. The order is: one sentence, who and how long, before and after, one action, Details. The normal input is at the bottom and steers the job.

- **Before and after** come from the QA kit's shots on `main` and on the change, at the same route, width and theme, cropped to what changed. When nothing visible changed there are no pictures, only one line on what was tested.
- **Details** holds the conversation, PR link, diff, checks, usage and the proof. Nothing is lost, it is one press away.
- **Undo** opens the revert PR as today (ADR 0027 decision 6), after one confirm in the same button.

## Every way a job can end

This table is the spec for the server and the list for the tests. "Tries" counts automatic runs for one job, at most 3.

| # | What happened | What the hub does by itself | What Luka sees |
|---|---|---|---|
| 1 | Merged | Cleans the folder | Fixed line, result page |
| 2 | Already fixed, proven | Closes the job, cleans | Fixed line, "Already fixed in #248", button Still happens |
| 3 | "Already fixed" or "can't reproduce", not proven | A different agent tries, told what the first one claimed | Nothing but the new agent's icon |
| 4 | Two agents could not reproduce it, or could not prove it is fixed | Stops trying | Needs you: "Two agents couldn't make it happen" (or "couldn't prove it is fixed", with the reason), button Add detail |
| 5 | The fix is in a protected path | Keeps the diagnosis | Needs you, button Fix: a normal thread with the diagnosis and Luka's own words in the input, not sent |
| 6 | It needs a product decision | Keeps the question | Needs you, button Answer; the answer goes to the same conversation |
| 7 | PR open but the gate says no (no proof possible, review blocks, too large) | Leaves the PR open | Needs you, the reason in plain words, button Look; the page offers Merge and Close |
| 8 | Result file missing or broken | One repair turn (#248), then a different agent | Nothing until tries run out |
| 9 | Crash, timeout or budget ceiling | Another try on a different agent, with the work so far | Nothing until tries run out |
| 10 | Out of usage | Moves once to the next agent (ADR 0057), else waits for the first reset | "Starts at 8:59 PM" |
| 11 | A picked agent is out or signed out | Waits for that agent, never swaps it | "Waits for Claude until 8:59 PM", or Needs you with Sign in |
| 12 | Nobody is signed in | Nothing starts | Needs you, button Sign in |
| 13 | The hub restarted in the middle | Continues the same job by itself, not counted as a try | Nothing |
| 14 | `main` moved, or a conflict | Rebase or repair turn, as today | Nothing |
| 15 | CI red | Up to 2 repairs, then row 7 | Nothing until then |
| 16 | GitHub or the network is down | Retries with growing pauses, keeps the finished work | "Waiting for GitHub" |
| 17 | Luka pressed Stop | Stops, keeps the work 7 days, **never starts again by itself** | "Stopped" in the day's list, button Try again on the page |
| 18 | Luka pressed Undo | Revert PR through the gate | "Undone"; the job is not queued again |
| 19 | 3 tries used | Stops trying | Needs you, one sentence on what was tried, button Try again |
| 20 | 12 runs today | Waits for tomorrow | "Starts tomorrow" |
| 21 | The same thing was added twice | Joins the job that exists | "Already working on it" |

Rules behind the table:

- The server decides the end and writes it as one value with one sentence. The web app draws it and never works it out from `reasons[]`.
- "Already fixed" is proven when the agent names the fixing commit, the runner sees its test fail on that commit's parent and pass on today's `main`, and the reviewer agrees that the test covers everything in Luka's words. Use the existing proof runner in `proof.ts` with other base and head commits.
- A reviewer that never answered says nothing about the claim: when its plan is used up the job waits for the reset (row 10, try not counted), otherwise it is one more try.
- Every ending has a test before its UI exists.

## What was found in the code (checked on `aba94c4`, 2026-12-13)

| Finding | Where |
|---|---|
| The wrong model label | `apps/web/src/App.tsx` `autoRunModelLabel` reads Antigravity's chat pick; the run's own `model` and `effort` are already in the ledger |
| One fixed model per lane | `apps/server/src/autoRun/lanes.ts` (`GOOGLE`, `CLAUDE`, `CODEX`), `guardrails.ts` `AUTO_RUN_MODEL` |
| "No change" hides the truth | `runner.ts` at `res.slug === "no-change"`; `findings.ts` `findingOutcomeFor` |
| The agent is told to write "Needs Luka:" inside a no-change result | `ops/prompts/autonomous-improvement.md`, "When it needs Luka" and section 5 |
| Notes over 600 characters refused; only 800 reach the prompt | `findings.ts` (two checks), `FrictionButton.tsx`, `prompt.ts` `formatFinding` |
| The fixer pack can miss completely: F4, about auto-runs, got `attachmentDraftSync.test.ts` and `api.ts` | `pack.ts`; F1 to F5 and the files of PRs 227, 229, 246 and 248 make a real test set |
| A stopped run gives its finding back to the queue. With self-start that is an endless loop | `findings.ts` `findingOutcomeFor`, the last line |
| A run that ends `held` sends no "needs you" push | `service.ts` `finished` |
| The QA sweep adds findings to the same queue Luka's jobs use | `service.ts` `sweepIfDue`, `findings.ts` |
| The reviewer is chosen per lane, so a picked Opus could review itself | `lanes.ts` `reviewPlan` |
| Raw dictation is used as the title | `findings.ts`; `threadNaming.ts` already makes short titles for threads |
| The app update already waits for live runs; a crash or a manual restart does not | `selfUpdate.ts` `busy`, `runner.ts` `recoverOrphans` |

## Slices

One PR per slice, in this order. Each leaves the app working, so it can stop after any of them.

**1. Honest endings.** The ending table in the server: one `end` value and one sentence per run, short titles (at most 40 characters) and a result line, the real agent and model in every view, full notes (4,000 characters, all of it in the prompt), the prompt and the result file with separate results for already fixed, protected, needs a decision and can't reproduce. Old ledger rows still read. The sheet keeps working and shows the new sentences; the wrong header label is gone. A table-driven test with a fake agent plays every row that slice 1 can reach.
*Stop here if:* a row cannot be told apart from another by what the runner knows. Say which one and ask.
*Built (2026-12-13, PR #263):* `apps/server/src/autoRun/endings.ts` and `apps/server/test/autoRunEndings.test.ts`. Every row could be told apart. Rows 11, 12, 20 and 21 are about what starts next and come with slice 2; so do the two repair turns of row 15 and the growing pauses of row 16. Four endings the table does not name were added: too large for one run (like row 5), Luka closed the pull request (like Stop), a dry run, and a job another run took over.

**2. It runs by itself.** Adding a job starts it. A small dispatcher wakes on: job added, run ended, usage reset, Pause lifted, hub start. One job is never started twice, also when two wake-ups come together. The pick per job, the second opinion, tries, Pause, continue after a restart, cleanup, and the hub's own finds kept apart from Luka's jobs. A better pack, measured on F1 to F5.
*Stop here if:* 50 fake jobs with random endings and 5 hub restarts in between leave a lost job, a double start, or a folder nobody owns.
*Built (2026-12-13):* `apps/server/src/autoRun/dispatcher.ts`, `findings.ts` (`autoStart`, `pick`, near-duplicate join), `runner.ts` (picked models/Codex/no-swap, CI repairs, transient GitHub retry, 7d worktree sweep keeping branch commits), `pack.ts` (F1-F5 benchmark), and `apps/server/test/autoRunDispatcher.test.ts` (passes 50-job + 5-restart stress gate).

**3. The card.** The popover and the iPhone sheet from the pictures, the pill, the input with the pick, the flag and "Queue as Auto Run" opening that input. The old sheet, seats, cap, Start panel and kill switch leave the app. `?autoRuns=1` links open the card.
*Built (2026-12-14, PR #265 and the slice 3 PR):* The server writes the card line by line (`apps/server/src/autoRun/glance.ts`, `state.glance`) and holds it to 60 words and 8 things to press in code: a busy moment sheds its least important lines first. The app draws it (`apps/web/src/components/AutoRunCard.tsx`, `utils/autoRun.ts`): a 372 px popover under the pill, a bottom sheet on the iPhone, the pick behind "Auto". Its rows match `mockup.html` to the pixel (329 px on the Mac, 426 px on the iPhone for the state of `b.png`). Jobs from before short titles get one at hub start (`nameOldJobs`). `AutoRunSupervisor.tsx`, `AutoRunQueue.tsx`, `AutoRunStart.tsx`, `FrictionButton.tsx`, their helpers and the rehearsals that drove them (`auto-run-start.mjs`, `auto-run-failover.mjs`) are deleted. Before it, PR #265 fixed two gaps of slice 2: a hub shutdown parked its jobs as stopped, and Start could swap a picked agent.
*Left for later, on purpose:* until slice 4 a tap on a job opens its thread, and the bar above that thread holds Stop, Undo (one confirm in the same button) and Try again. The server still has the routes and the state fields of the old window (seats, cap, kill switch, account pause, Start, Stop all); slice 5 removes them. Pause on the card also lifts the kill switch file.
*Where the build differs from the pictures:* see "Decisions in slice 3" below.

**4. The job page.** The result block, before and after, Undo, the one action per ending, Details.
*Built (2026-12-14):* The server writes the page line by line (`apps/server/src/autoRun/page.ts`, `run.page`), the app draws it (`apps/web/src/components/AutoRunPage.tsx`, `hooks/useAutoRunPage.ts`). Its rows match `mockup.html` to one pixel, on the Mac (also with Calm UI) and the iPhone. Before and after are the QA kit's own shots of `main` and of the change, cropped to what changed (`pictures.ts`). Every ending has its one action on the page and on the card's button, and the bar above the thread is gone. New on the server: Merge and Close for a pull request that waits, "Fix it in a thread", more detail on a job, follow-up jobs, and a conversation that can go on after its folder was cleaned up. `ops/qa/rehearsals/auto-run-page-pictures.mjs` compares the page with the mockup in numbers, `auto-run-glance.mjs` presses every button for real, and `npm run craft` has the check `auto-run-page`.
*Where the build differs from the pictures:* see "Decisions in slice 4" below.

**5. Remove and prove.** Ratings and yield leave the app and the Morning Brief (the tables stay). Docs: `docs/auto-run.md` rewritten short, `docs/ui-spec.md`, ADR status, ledger row R12, the seat-order idea closed. The real runs are done (see "The real runs").

## How it is tested

1. **Endings on every check:** the fake agent plays all 21 rows in `npm test`. Build its events from each agent's real stream shape (`docs/LESSONS.md`, 2026-12-13).
2. **Scratch hub rehearsal:** `node ops/qa/rehearsals/auto-run-glance.mjs`. Real clicks: add, pick, pause, resume, stop, try again, undo, a tap on a job, "Queue as Auto Run", hub killed in the middle. `node ops/qa/rehearsals/auto-run-card-pictures.mjs` shoots the card in the states of the pictures. Open every screenshot and look at it.
3. **Craft gate:** Mac 1440 and iPhone 390, light and dark, Reduce Motion, VoiceOver names, 44 pt targets, the word and button limits above (the `auto-run-card` check of `npm run craft` measures the limits on every PR).
4. **Real runs, once:** on the live hub after slice 4, three small real problems, one picked for Claude, one for Gemini, one for Codex, from adding to merged, then one Undo. Luka agreed to this usage. Do it before 2026-12-25, when the ChatGPT trial ends.
5. **Done when:** all three real jobs end in a true line on the card without anyone touching them, and a week later no job is stuck, lost or wrongly called fixed.

## Decisions in slice 3

Luka answered two questions on 2026-12-14, where the build and the pictures disagreed:

1. **The pill with one job building and one that needs him says "Needs you".** `b.png` shows "1 building" in that moment; the order of weight in "The card" above wins. The amber dot tells him something waits while a job runs.
2. **The iPhone sheet's top corners use the 20 px token.** The picture has 28 px. The sheet matches every other sheet in the hub and no radius token is added.

Decided while building, without a question because the pictures and the plan do not cover them:

- **A busy card sheds lines instead of scrolling.** Order: yesterday's fold, the hub's own finds, the second "needs you" line (it joins "N more need you"), extra running jobs ("N more building"), waiting jobs ("N more waiting"), today's fold. Only then are the longest lines cut to fewer words.
- **A long reason keeps its first whole clause** ("The fix is in the auto-runner itself") instead of being cut in the middle. A question is never cut this way.
- **Light theme** has no approved picture. It uses the same layout with the light tokens.
- **The failover rehearsal is gone with the seat list** (`auto-run-failover.mjs`). The failover itself is unchanged in the server and is covered by its unit tests; nothing drives it through the app until slice 5 decides what is left of it.

## Decisions in slice 4

Luka answered three questions on 2026-12-14 (ADR 0065, decisions 14 to 16):

1. **The PR number stays in "Already fixed in #248"**, as drawn. It is the only number in any result block.
2. **A message on a finished job starts a follow-up job.** The new job knows the fix it follows and starts by itself.
3. **After "Fix it in a thread" the job leaves Needs you.** The day's list says "In a thread"; the job's page keeps a button back to that thread.

Decided while building, without a question because the pictures and the plan do not cover them:

- **The message box is the app's own**, so it is wider than the drawn one and keeps Tidy up, the microphone and Send. On a job's page it is one line without the agent and model pickers, because the job's own agent reads it.
- **On the phone the back arrow leads to the thread Luka came from, else Home.** The pill, the flag and usage stay in the header next to it.
- **A press on the two pictures makes them big**, one under the other. A press again makes them small.
- **The page offers "Merge" without a second question.** "Close" and "Undo" ask once, because they take something away.
- **A job nobody named yet shows Luka's own first words on its page**, with more room than the 40 characters of the card.
- **Details stays where Luka left the page.** A running job's conversation does not scroll by itself.

## The real runs (2026-12-14, on the live hub)

Three real problems, one per agent, and one Undo. Nobody touched a run; the only thing asked of Luka was one answer.

| Job | Agent | How it went |
|---|---|---|
| A reply from two days ago said "yesterday" | Claude, Sonnet 5.5 | Merged on the first try in 13 minutes (#275) |
| A new thread's stand-in title showed "## Goal" and cut words | Codex, GPT-6.2-Sol | First try red under load, second try merged (#277) |
| A microphone in the Auto-runs input (Luka's own job) | Gemini 4 Hydrogen | Asked Luka one question and went on in the same conversation; the review then found that a dictation on the iPhone would also land in the thread's box; second try merged (#280) |
| Undo of the first one | | One press, one confirm in the same button, revert pull request #281 |

What the runs showed, fixed in #278:

- **Red only because the Mac was busy.** Four lanes tested at once and five-second timeouts failed in files nobody had touched. The failed files now run once more, alone; `verify` still decides.
- **Two equal pictures** for twelve pixels of a pulsing dot. Only a change an eye can see counts now.
- **A second pull request next to an open one.** A run that breaks after its pull request is open now leaves that one for Luka (row 7).
- **Git buttons in the header of a job page,** "Running cd…" as the line of a working agent, and a title that ended on "and".
- **Accounts paused in the old window** had no way back in the app, and the card called them out of usage. The card now says who paused them and Resume lifts it (#272).

Known limits, not fixed:

- When much of a screen moves between two shots, the pictures show the whole window, and the change is small in it (the Codex job).
- Pictures made before #278 stay as they are.
- F4 ("no auto runs work on Antigravity") ended as "Two agents couldn't make it happen". Gemini's runs do work since #248; Luka can close it or add a detail.

## Kickoff for slice 5 (copy from here)

Model: **Opus 5.5**, thinking **high**.

```text
Session title: Auto-runs 05 · Remove and prove
Section: 3 · Auto-runs · 4/5

Build slice 5, the last one, of the Auto-runs rebuild in Luka Hub (repo kljajic-luka/luka-hub, ADR 0065): remove what is left of the old window and prove the new one. Slices 1 to 4 are on main.

Read first, in this order:
1. docs/ideas/2026-12-13-auto-runs-glance-plan.md ("Slices", "How it is tested", the "Built" notes, "Decisions in slice 4", "The real runs")
2. docs/adr/0065-auto-runs-glance.md (decisions 1, 3 and 7, "Consequences")
3. AGENTS.md, the auto-run lines of docs/LESSONS.md, docs/auto-run.md, the ledger row R12 in docs/research/2026-12-08-autorun-verified-upgrade-loop/ledger.md

Remove from the app and the Morning Brief: the day-14 ratings and the yield (VerdictButtons.tsx, autoRunDigest's verdict part in apps/server/src/watch/brief.ts, createAttentionTimer and the verdict helpers in apps/web/src/utils/autoRun.ts). The tables and their records stay. Remove from the server what only the old window used: the routes and state fields for seats, cap, kill switch, account pause, Start's checklist, Stop all, seen and attention. First list every caller of each one (the app, the CLI in ops/, the rehearsals, the tests) and keep what the CLI or the dispatcher needs. The daily limit of 12 runs stays in code, and the kill switch file keeps working. Decide what is left of the failover of ADR 0057 and say so in the ADR.

Docs: rewrite docs/auto-run.md short (what it is, the card, the job page, every ending, the gate, how to test), add the card and the job page to docs/ui-spec.md, set ADR 0065 to built, turn R12 into rejected, and close docs/ideas/2026-12-13-auto-run-seat-order-control.md.

Rules: fetch origin and work in a fresh worktree from origin/main. The main checkout runs the live hub: never build, pull or switch branches there. Keep the merge gate, the proof, the size limits and the protected paths exactly as strong as they are. Old ledger rows still read. No new features.

Prove it: node ops/qa/checks.mjs, node ops/qa/rehearsals/auto-run-glance.mjs on a scratch hub, node ops/qa/rehearsals/auto-run-page-pictures.mjs. Then, on 2026-12-21 or later (a week after slice 4 went live on 2026-12-14), read the live hub's jobs without changing them: is any job stuck, lost or wrongly called fixed? List each job with its ending and check three "fixed" ones against main by hand.

Finish: one PR with auto-merge, watched until MERGED. Delete docs/state/next/auto-runs.md, set the plan's status, archive the sessions of this workstream and delete its sidebar section, and tell Luka in a few plain sentences what is gone, what is left and what you could not verify.
```
