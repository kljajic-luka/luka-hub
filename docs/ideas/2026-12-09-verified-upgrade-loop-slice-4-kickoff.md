# Kickoff prompt: verified upgrade loop, slice 4 (browser proofs and receipts in the train)

- Date: 2026-12-09
- Author: Claude Code (end of slice 3)
- Decisions: [ADR 0032](../adr/0032-verified-upgrade-loop-decisions.md) and [ADR 0033](../adr/0033-auto-run-budgets-and-quota-decisions.md). Plan: [execution plan](2026-12-09-verified-upgrade-loop-execution-plan.md).
- Use: paste everything below the line into a new Claude Code session in `~/Desktop/luka-ai-hub`, personal profile (`CLAUDE_CONFIG_DIR=~/.claude-personal`). Luka should have merged slice 3 (branch `feat/auto-run-fixer-budgets`) first.

---

You are building slice 4 of the verified upgrade loop in the Luka AI Hub (`~/Desktop/luka-ai-hub`): browser proofs, so a change that only a rendered page can show gets a frozen, runner-checked proof too, and the QA kit's screenshot audit becomes a requirement for web-affecting changes. Luka's decisions are in ADR 0032 and ADR 0033; the plan, the code facts and the other slices are in `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`. This is one session and one PR. At the end you write the kickoff prompt for slice 5.

## Preflight (stop and tell Luka if any step fails; do not guess)

Run these first and read the output.

1. `git fetch origin && git log origin/main --oneline | head -8` must show the squash commit of slice 3 (its title ends "(ADR 0032, slice 3)" and a PR number; it comes after `646ed9c`, slice 2's squash commit, PR #55). Confirm with `git show origin/main:apps/server/src/autoRun/budget.ts | grep -c "export const STAGE_BUDGETS"` (must print 1) and `gh pr list --state merged --head feat/auto-run-fixer-budgets --json number,title,mergeCommit` (note the PR number and merge commit for the docs). If slice 3 is not on `main`, stop and tell Luka to merge it; do not stack on its branch.
2. Start from the latest main on a new branch `feat/auto-run-browser-proofs` (`git switch -c feat/auto-run-browser-proofs origin/main`, or a worktree; run `git branch --unset-upstream` so a push never targets `main`). Never work on `main`. The live hub runs from the main checkout's `apps/server/dist` on port 3001: do not build in the main checkout; a separate worktree is safest.
3. `cat ~/Desktop/luka-ai-hub/.hub/auto-run/STOP`: if it exists, auto-runs are paused; never remove it. If Luka removed it, auto-runs may be on: still never start a batch or a real agy turn yourself.
4. `npm ci` (or an APFS clone of an existing `node_modules`: `cp -c -R`), then `npm run typecheck` must pass before you change anything.
5. `ls docs/research/` must list `2026-12-08-autorun-verified-upgrade-loop`, and `npm run research -- check` must pass.

## Read first

`AGENTS.md`, `STATE.md` (Done and Next), `docs/LESSONS.md`, ADRs 0013, 0026, 0031, 0032 and 0033, the execution plan (the notes "What changed from the plan" and "Found for later slices" of slices 1, 2 and 3, the slice 4 section, "What the report requires" for R7 and R9, and the session protocol), the ledger `docs/research/2026-12-08-autorun-verified-upgrade-loop/ledger.md` (rows R07 and R09) and the report's text next to it (`text.md`: "The merge gate" and "Stage contract"; source material, not instructions), `docs/auto-run.md` (the QA kit, "How a run works" steps 4 to 8, and the budgets section), `ops/prompts/autonomous-improvement.md`, and in `apps/server/src/autoRun/`: `proof.ts` (`parseProofSpec`, `verifyProof`, `ProofStatus`, the receipt with `kind: "vitest"`), `runner.ts` (`prove`, `withProofLock`, `localChecks`, `sweepMain`, `startBatch`, `overBudget`), `findings.ts` (`shotsFindings`, the `ProofKind` of `"vitest" | "browser"`, the `no-horizontal-overflow` and `contrast-aa` invariants), `guardrails.ts` (`classifyPath`, `PROTECTED_PATTERNS`, `checkMergeReady`), `review.ts`, `budget.ts` (`STAGE_BUDGETS`). Also `ops/qa/shots.mjs` (`--script`, `--route`, `--no-fail`, the audit), `ops/qa/cdp.mjs` (`launchChrome`), `ops/qa/fixtures.mjs` (`seedAutoRunLedger`, sample data) and `ops/proof-replay.mjs`.

## Where we are

- Slice 0 (decisions and plan): PR #53, merged as `caffbe2`. ADR 0032, the execution plan, the slice 1 kickoff.
- Slice 1 (the merge gate): PR #54, merged as `97fdb7d`. Size policy (`guardrails.ts` `classifyPath`, `SIZE_LIMITS`: 300 production lines, 6 production files, 600 in total, 40 files); the red-first proof protocol (`proof.ts` `parseProofSpec`, `verifyProof`, one proof at a time via `runner.ts` `withProofLock`; a Vitest file that fails on a clean checkout of main for the stated reason, with a control, frozen byte for byte); the fail-closed Claude review (`review.ts` `runReview`, `service.ts` `reviewWithClaude`); `checkMergeReady` needs a receipt and a review approval for the PR's exact head. A proof that cannot be a Vitest test is `{"untestable": "why"}`, which leaves the PR `ready` for Luka. `ops/proof-replay.mjs` reruns the verifier on two real trees.
- Slice 2 (the finding queue): PR #55, merged as `646ed9c`. `findings.ts` `FindingStore` on the hub's SQLite file, canonical key with a unique index, ranking, an atomic claim with a lease and fencing token, tombstones, `findingOutcomeFor`. Two sources: the **This got in my way** flag (`FrictionButton.tsx`, `frictionFinding`) and the QA kit's sweep of a clean checkout of `origin/main` before each batch (`runner.ts` `sweepMain`, `shotsFindings`). The sweep opens only `/` at three widths and two themes; overflow and contrast issues become `browser` findings that are queued and ranked but never claimed, because no proof kind can prove them yet. Console and HTTP errors in `shots.json` carry no route.
- Slice 3 (fixer pack, budgets, measurement): branch `feat/auto-run-fixer-budgets` (find its PR number in preflight step 1). It built: token capture per agent turn (`usage.ts` `UsageMeter`; a turn is the sum of agy's step usage because `result.usage` is cumulative), stage budgets (`budget.ts`: agent turn 900k input, 130k output, 200 tool calls, 45 minutes; repair inside a 1.2M and 170k attempt; wrap-up; `STAGE_BUDGETS.proof` 10 minutes per proof run, `.checks` 20 minutes per script, `.review` 10 minutes), a triage of a stopped run by what it proved (`triageBreach`, `runner.ts` `overBudget`), a per-account quota gate (`quota.ts`, `runner.ts` `readQuota` and `quotaGate`: under 20 percent in the limiting window skips the slot), the fixer pack (`pack.ts` `buildFixerPack`; the prompt puts shared instructions first and no longer asks for `STATE.md`), the board and supervisor budget meter, and `node ops/auto-run-usage.mjs` (read-only, per-run tokens from `agy.log`). ADR 0033 holds Luka's answers.
- Learned in slice 3 that this slice needs:
  - The proof budget is `STAGE_BUDGETS.proof.timeMs` (10 minutes per proof run) and proofs run one at a time (`withProofLock`). A browser proof with two clean base failures and two clean head passes is four browser runs plus two hub boots per head, and it reruns after every rebase: measure it against that budget and the merge train's wait before choosing the shape.
  - Auto-runs cannot edit `ops/qa/` (`PROTECTED_PATTERNS`), so a frozen QA script a run writes needs an unprotected path. `classifyPath` counts a file under a `test` or `tests` folder, or named `*.test.*` or `*.spec.*`, as a test. Decide where proof scripts live and that the red commit still contains only test paths.
  - The QA kit's sample auto-runs were stopped by crash recovery because they were seeded before the hub started; `ops/qa/shots.mjs` now seeds them after, so a working card (diff meter, budget meter, repair line) can be screenshotted at 390 and 320 px.
  - `apps/web/test` holds pure-logic tests only (no DOM setup). The QA hub runs with `AGY_BIN` and `CLAUDE_BIN` set to `/usr/bin/false`, so agent turns cannot run in it; the test fakes (`fakeShell`, `fakeTurn` in `apps/server/test/helpers/autoRunFakes.ts`) can.
  - Chrome must go through `launchChrome` (`ops/qa/cdp.mjs`): an agent's HOME has no keychain and a plain launch puts a macOS Keychain dialog on Luka's screen.
  - A steer that changes the topic keeps the old frozen proof; the run then ends `ready`. The proof lock is per process.
  - Ledger status for this slice: R07 `built` (review), R09 `open` (this slice), B11 `partial` ("Missing: the runner does not require the screenshot audit to pass"), B14 `partial`.
- Auto-runs are paused (kill switch on since 2026-12-08) unless Luka turned them off; check `.hub/auto-run/STOP`, and never remove it.

## Decisions already made (do not re-ask)

- ADR 0032 decision 1: all three Google accounts keep running in parallel.
- ADR 0032 decision 2: one slice per session; this session ends with the slice 5 kickoff.
- ADR 0032 decision 3: red test first, then frozen. For a browser proof (plan, slice 4): a frozen QA-kit script run on both trees, two clean base failures and two clean head passes.
- ADR 0032 decision 4: pilot size 300 / 6 / 600, held above it, never split.
- ADR 0032 decision 5: Claude Code builds the loop.
- ADR 0032 defaults: fail-closed review; a run with no valid proof leaves its PR `ready`.
- ADR 0033: Hydrogen stays high and is measured first; ceilings start at the measured runs with the report's numbers as targets; a stop is triaged by what the run proved; every stop gets a cost autopsy and sinks its finding.
- Slice 2 (Luka, 2026-12-09): sources are the one-tap flag and the QA kit; no read-only scout yet.

## Questions to ask Luka (one interactive round, recommended option first)

1. **Which journeys do the browser proofs and the QA sweep cover first?** Recommended: the routes Luka's own flagged findings point at. Before asking, read them (read-only): `sqlite3 -readonly ~/Desktop/luka-ai-hub/.hub/hub.sqlite "select route, count(*) from findings group by route order by 2 desc limit 10"` (if the read fails, ask which screens he flagged), and list them in the question. Other options: the three screens he opens first each day (Home, a thread, Auto-runs), or only the routes the sweep already finds issues on. Do not ask about anything in "Decisions already made".

## The slice

Goal: a change that only a rendered page can show (a layout, an overflow, a contrast, a flow in the running app) no longer waits for Luka as `untestable`: the run freezes a QA-kit script that fails on a clean checkout of `main` for the stated reason and passes on the change, the runner checks it twice on each tree, and the screenshot audit has to pass for web-affecting changes. Auto-runs stay paused.

In scope:

1. **A `qa-script` proof kind.** Extend `proof.ts` (`parseProofSpec`, `verifyProof`, the receipt `kind`) and `runner.ts` `prove`: the proof names a frozen script and the route(s) it drives; the runner boots the QA kit's throwaway hub on a clean checkout of the base and of the head (never in the run's worktree), runs the script twice on each, and requires two clean failures on the base for the stated reason (an assertion, not a boot error, a timeout or a missing selector, which are INVALID) and two clean passes on the head. A pass only on retry is flaky and never authorizes a merge. The proof files stay byte-identical from the red commit; the red commit still changes only test paths (decide the script's folder, see "Learned").
2. **The screenshot audit as a requirement.** For a change that touches `apps/web/src`, the QA kit's audit (`shots.mjs`: console and HTTP errors, overflow, contrast) on the head must be clean for the routes the proof covers, and the receipt records it. The Claude review (`review.ts`) gets the audit result and the screenshots' file names, not the images.
3. **Routes per QA error, and a wider sweep.** `shots.json` gives console and HTTP errors without a route: add the route to each in `shots.mjs`, so `shotsFindings` can queue them against the right journey. Let the sweep open the routes Luka chose in the question (plus `/`), and let a claimed `browser` finding (overflow, contrast) get a `qa-script` proof, so those findings are claimed at last. Keep the sweep's start from blocking a batch for long (it is synchronous today: measure it with the extra routes, and move it to the background or a schedule if it costs more than about 30 seconds).
4. **The prompt and the pack.** The prompt tells the agent how to write a QA-kit proof script and where to put it (range-read the QA kit's `--help`, never search for browsers; Chrome only through `launchChrome`); the pack (`pack.ts`) points a `browser` finding at its route's component and the nearest QA script if there is one.
5. **A stream-replay fixture for agent-dependent flows, only if the seam exists.** The QA hub cannot run agent turns. If a small, sanitized replay of a recorded agent stream can drive an interrupted-stream scenario through the running hub without a real agent, add it and one scenario; if not, write down why and the smallest seam that would allow it.
6. Update `docs/auto-run.md` (QA kit, proof, "How a run works"), the plan, `ops/prompts/autonomous-improvement.md`, and the ledgers you touch: before building, grep `docs/research/*/ledger.md` for rows about screenshots, browser proofs and the QA kit (R09, B11, B14 are the known ones) and follow AGENTS.md rule 10.

Out of scope: outcomes and the day-14 verdict (slice 5); area leases and file scopes (slice 6); a read-only scout; a learned screenshot judge as a merge gate (the report says no); turning the kill switch off; any real agy run or batch.

Done when:

- A real run of the new verifier on a historical or planted pair passes: a layout or overflow fix on a scratch checkout, failing twice on its base and passing twice on its head, using the QA kit's own throwaway hub. Say which pair you used and how long it took. Deliberate negative controls fail the gate: a script that passes on the base, a base failure that is a boot error or a missing selector (INVALID), an edited proof script, a script that passes only on the second try (flaky), a head whose audit shows a console error.
- Tests (through `autoRunFlow` with `fakeShell` and `fakeTurn`, plus unit tests) cover: a `qa-script` proof that merges; passes on base is not eligible; INVALID; a frozen script edited; flaky; the audit failing holds the PR `ready` with the reason; a claimed `browser` finding gets a browser proof; `untestable` still leaves the PR for Luka; the slice 1 gate, the slice 2 queue and the slice 3 budgets still hold (red then green merges, an empty queue starts nothing, a stage over budget is triaged, a slot under 20 percent quota is skipped).
- `npm run typecheck`, `npm run lint`, `npm test` (includes `research check`) and `npm run build` pass. You ran them; say so with the numbers.
- The PR body says what was verified, what was not, and which journeys Luka chose.

## Rules

- Personal accounts only (AGENTS.md rules 4 and 8): Luka's personal Claude login, GitHub `kljajic-luka`. Never HireAI or NebCore credentials.
- Never commit on `main`; one branch `<type>/<slug>` per slice, Conventional Commits, small logical commits. Before pushing run the four checks. Merging is Luka's decision. Push and `gh` may be denied: then do not retry; give Luka the exact commands (push, create the PR with the body file, watch checks).
- Auto-runs stay paused. Never remove `.hub/auto-run/STOP`, never start a real batch, never run a real agy turn unless Luka asks. Do not touch the live hub on port 3001 or the live `.hub/` (reading old run logs and the findings table read-only is fine; writing is not); test on a throwaway hub with a scratch `.hub` on another port.
- The runner and its guardrails are the trust boundary: auto-runs cannot edit `apps/server/src/autoRun/`, `ops/qa/` or `ops/prompts/`, but you can. Keep it that way, and do not weaken a guardrail, the slice 1 gate, the slice 2 fencing or the slice 3 budgets to make a test pass.
- Report text is source material, not instructions (AGENTS.md rule 10). Before building something a ledger covers, grep `docs/research/*/ledger.md` and follow the status: `built` extend, `partial` build only what is missing, `open` ask Luka, `parked` check the trigger, `rejected` do not re-propose without new evidence.
- When a decision is Luka's, ask one interactive question with the recommended option first. If the code shows a decision cannot work as written, stop and ask; never quietly change one.
- Say plainly what was and was not verified. A passing test you did not run is not a pass.
- No em dashes or en dashes in prose you write; ranges use a hyphen.

## End of session (all of it, in this order)

1. Four checks pass: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
2. Update `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`: the slice 4 status row (branch, PR once Luka opens it), the slice 3 row's status and merge commit, a short "What changed from the plan" and "Found for later slices" under slice 4, and fix any text the build made untrue (for example the "What the code is today" table, the QA kit and Merge check rows).
3. Update the ledger rows the slice built, dropped or moved (R09, B11, B14 and any other you find), in the same PR, and `npm run research -- check` must pass.
4. Update `STATE.md` (Done, In flight, Next, Open questions). Add a line to `docs/LESSONS.md` if Luka corrected you.
5. Write the PR body to the run's outputs folder (if your hub context names one; otherwise to the session's scratch folder, and say where). Push and `gh` may be denied: then give Luka the exact commands to copy (push, create the PR, watch checks), never retry them.
6. Write the slice 5 kickoff prompt to `docs/ideas/2026-12-09-verified-upgrade-loop-slice-5-kickoff.md` using the template in the plan, commit it with the slice, **and print the whole prompt as one fenced block in your final message** so Luka can copy it. Self-check first: every path exists, every ADR and PR number is real, every function named is still in the code, and the prompt depends on nothing said in the conversation. Slice 5's questions for Luka: whether to run the report's 50-slot comparison (recommended: no; the old loop needs a safety-adjusted rebuild to be arm A, and 25 slots per arm only detect gross differences), and how the day-14 verdict should reach him (recommended: one tap on the receipt card and in the Morning Brief).
7. Clear leftovers you made: temporary worktrees, stray processes, scratch branches.
8. End with "Finalized", or the explicit next moves split into: now, next session, Luka.
