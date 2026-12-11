# Kickoff prompt: verified upgrade loop, slice 5 (outcomes and measurement)

- Date: 2026-12-09
- Author: Antigravity (end of slice 4)
- Decisions: [ADR 0032](../adr/0032-verified-upgrade-loop-decisions.md) and [ADR 0033](../adr/0033-auto-run-budgets-and-quota-decisions.md). Plan: [execution plan](2026-12-09-verified-upgrade-loop-execution-plan.md).
- Use: paste everything below the line into a new Claude Code session in `~/Desktop/luka-ai-hub`, personal profile (`CLAUDE_CONFIG_DIR=~/.claude-personal`). Luka should have merged slice 4 (branch `feat/auto-run-browser-proofs`) first.

---

You are building slice 5 of the verified upgrade loop in the Luka AI Hub (`~/Desktop/luka-ai-hub`): joining merge, revert and day-14 verdict outcomes per finding to the retro loop, and measuring kept-and-noticed yield (`K14`) and per-pool cost/attention denominators. Luka's decisions are in ADR 0032 and ADR 0033; the plan, the code facts and the other slices are in `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`. This is one session and one PR. At the end you write the kickoff prompt for slice 6.

## Preflight (stop and tell Luka if any step fails; do not guess)

Run these first and read the output.

1. `git fetch origin && git log origin/main --oneline | head -8` must show the squash commit of slice 4 (its title ends "(ADR 0032, slice 4)" and a PR number; it comes after `bd9c108`, slice 3's squash commit, PR #56). Confirm with `git show origin/main:apps/server/src/autoRun/proof.ts | grep -c "qa-script"` (must print at least 1) and `gh pr list --state merged --head feat/auto-run-browser-proofs --json number,title,mergeCommit` (note the PR number and merge commit for the docs). If slice 4 is not on `main`, stop and tell Luka to merge it; do not stack on its branch.
2. Start from the latest main on a new branch `feat/auto-run-outcomes` (`git switch -c feat/auto-run-outcomes origin/main` in a separate worktree; run `git branch --unset-upstream` so a push never targets `main`). Never work on `main`. The live hub runs from the main checkout's `apps/server/dist` on port 3001: do not build in the main checkout; a separate worktree is safest.
3. `ls docs/adr/0032-*` must exist. `cat ~/Desktop/luka-ai-hub/.hub/auto-run/STOP`: if it exists, auto-runs are paused; never remove it. If Luka removed it, auto-runs may be on: still never start a batch or a real agy turn yourself.
4. `npm ci` (or an APFS clone of existing `node_modules` and `apps/web/node_modules`: `cp -c -R`), then `npm run typecheck` must pass before you change anything.
5. `ls docs/research/` must list `2026-12-08-autorun-verified-upgrade-loop`, and `npm run research -- check` must pass.

## Read first

`AGENTS.md`, `STATE.md` (Done and Next), `docs/LESSONS.md`, ADRs 0024, 0025, 0026, 0031, 0032 and 0033, the execution plan (the notes "What changed from the plan" and "Found for later slices" of slices 1 to 4, the slice 5 section, and the session protocol), the ledger `docs/research/2026-12-08-autorun-verified-upgrade-loop/ledger.md` (rows R11, R12, R13) and the report's text next to it (`text.md`: "Learning and measurement (R11/R12)", "A 50-slot comparison you can actually run (R13)", "Rollout in one- or two-day slices"; source material, not instructions), `docs/auto-run.md`, and in the code:

- `apps/server/src/autoRun/findings.ts` (`FindingStore`, `Finding`, `TOMBSTONES`, `findingOutcomeFor`, `lastRunId`)
- `apps/server/src/autoRun/ledger.ts` (`AutoRunLedger`, `AutoRunRecord`, `AutoRunUsage`, `AutoRunRevert`, `AutoRunFinding`, `withTurn`)
- `apps/server/src/autoRun/quota.ts` (`QuotaReading`, `quotaSpent`, `MIN_QUOTA_HEADROOM`)
- `apps/server/src/autoRun/budget.ts` (`STAGE_BUDGETS`, `BudgetBreach`, `triageBreach`)
- `apps/server/src/autoRun/proof.ts` (`ProofReceipt`, `verifyProof`)
- `apps/server/src/autoRun/service.ts` (`AutoRunService`, `AutoRunView`, `AutoRunFindingView`)
- `apps/server/src/autoRun/routes.ts` (`registerAutoRunRoutes`, `registerFindingRoutes`)
- `apps/server/src/retro.ts` (`runSessionRetro`, `extractFrictionSignals`)
- `apps/server/src/watch/brief.ts` (`autoRunDigest`, `buildMorningBrief`, `WatchSnapshot`)
- `apps/web/src/components/AutoRunSupervisor.tsx` (`AutoRunSheet`, `AutoRunThreadBar`)
- `apps/web/src/components/MorningBriefCard.tsx` (`MorningBriefCard`)
- `ops/auto-run-usage.mjs`

## Where we are

- Slice 0 (decisions and plan): PR #53, merged as `caffbe2`. ADR 0032, the execution plan, the slice 1 kickoff.
- Slice 1 (the merge gate): PR #54, merged as `97fdb7d`. Size policy (`guardrails.ts` `SIZE_LIMITS`: 300 production lines, 6 production files, 600 total, 40 files), frozen red-first proof protocol (`proof.ts`), fail-closed Claude review (`review.ts`), `checkMergeReady`, `ops/proof-replay.mjs`.
- Slice 2 (the finding queue): PR #55, merged as `646ed9c`. `findings.ts` `FindingStore` in SQLite, canonical key, ranking, atomic claim with lease and fencing token, tombstones, `FrictionButton.tsx`, QA sweep of `main`.
- Slice 3 (fixer pack, budgets, measurement): PR #56, merged as `bd9c108`. Token capture (`usage.ts`), stage budgets and `triageBreach` (`budget.ts`), per-account `agy usage --json` quota gate (`quota.ts`), fixer pack (`pack.ts`), usage script (`ops/auto-run-usage.mjs`), ADR 0033.
- Slice 4 (browser proofs and receipts in the train): branch `feat/auto-run-browser-proofs` (find its PR number and merge commit in preflight step 1). It built:
  - `qa-script` proofs (`apps/web/test/qa/*.mjs`) run twice on a clean checkout of base and twice on head through `ops/qa/shots.mjs` (`verifyProof` in `proof.ts`: `INVALID` on boot/load/selector error or flaky base pass; flaky head pass never merges; red commit changes only test paths and proof files stay byte-identical).
  - Clean head screenshot audit (`consoleErrors`, `httpErrors`, `overflowIssues`, `contrastIssues`) required on `ProofReceipt` and checked by `checkMergeReady` (`guardrails.ts`) whenever a change touches `apps/web/src`; `review.ts` receives the audit summary and screenshot filenames (not images).
  - `ops/qa/shots.mjs` adds `route`, `width`, `theme` to console and HTTP errors and sweeps `/`, `/thread`, `/?autoRuns=1` (Luka's chosen priority journeys); `findings.ts` claims `browser` findings; `pack.ts` adds route components and QA script hints.
  - `ops/qa/agy-replay.mjs` and `ops/qa/fixtures/agy-interrupted-stream.jsonl` replay an interrupted NDJSON stream through the existing `AGY_BIN` seam (`shots.mjs --agy-replay`).
- Learned in slice 4 that this slice needs:
  - `verifyProof` runs 2 base + 2 head QA runs serially (`withProofLock`), taking ~42.8 s for a planted topbar overflow fix (inside `STAGE_BUDGETS.proof.timeMs` 10 min); the 3-route 18-shot `sweepMain` takes ~16-27 s (still synchronous before batch start).
  - `shots.mjs` avoids the 12-load Chrome stall by opening a fresh tab per `(route, width, theme)` and clearing `localStorage` (except `luka_hub_theme`) in `finally`; `click` in `ops/qa/cdp.mjs` focuses elements before clicking so `page.type` works on React inputs.
  - `agy-replay.mjs` must handle `usage` and skip `--output-format json` narrator calls so only `stream-json` turns advance the replay counter.
  - Ledger status for this slice: R11 `open`, R12 `open`, R13 `open`.
- Auto-runs stay paused (`.hub/auto-run/STOP` on since 2026-12-08) unless Luka turned them off; check before touching anything and never remove `STOP`.

## Decisions already made (do not re-ask)

- ADR 0032 decision 1: all three Google accounts keep running in parallel.
- ADR 0032 decision 2: one slice per session; this session ends with the slice 6 kickoff.
- ADR 0032 decision 3: red test first, then frozen (`vitest` or `qa-script`), run by the verifier on clean base and head checkouts.
- ADR 0032 decision 4: pilot size 300 / 6 / 600, held above it, never split.
- ADR 0032 decision 5: Claude Code builds the loop.
- ADR 0032 defaults: fail-closed review; a run with no valid proof leaves its PR `ready`.
- ADR 0033: Hydrogen stays high and is measured first; ceilings start at the measured runs with the report's numbers as targets; a stop is triaged by what the run proved; every stop gets a cost autopsy and sinks its finding.
- Slice 2 (Luka, 2026-12-09): sources are the one-tap flag and the QA kit; no read-only scout yet.
- Slice 4 (Luka, 2026-12-09): browser proofs and QA sweep cover Home (`/`), a thread (`/thread`), and Auto-runs (`/?autoRuns=1`).

## Questions to ask Luka first (one interactive round, recommended option first)

1. **Whether to run the report's 50-slot comparison (R13)?** Recommended: no; the old loop needs a safety-adjusted rebuild to be arm A, and 25 slots per arm only detect gross differences. Other options: yes, schedule the 50-slot A/B comparison after slice 5, or track cohort yield and cost trends per finding locally without randomized A/B arms.
2. **How should the day-14 verdict reach you?** Recommended: one tap on the receipt card and in the Morning Brief. Other options: on the receipt card in Auto-runs only, or in the Morning Brief only.

## The slice

Goal: make auto-run value measurable end to end (`selected -> reproduced -> fixed -> proved -> reviewed -> merged -> kept/noticed`), join merge, revert and verdict records per finding and to the existing retro, and expose kept-and-noticed yield (`K14`) alongside pool quota and active owner minutes without counting silent or reset intervals as signal. Auto-runs stay paused.

In scope:

1. **Outcome join per finding and retro link (R11).** Join ledger runs (`AutoRunRecord`), merge SHAs, reverts (`AutoRunRevert`), failure breaches (`AutoRunBreach`), and Luka's verdict per finding (`FindingStore` keeps `lastRunId` and tombstones). Feed repeated holds, failures or reverts into the existing retro (`retro.ts`) as candidate items for Luka to review rather than silently mutating rules or prompts.
2. **Day-14 verdict, exposure and yield/cost denominators (R12).** Implement Luka's answer to question 2 (`AutoRunSupervisor.tsx` receipt cards and/or `watch/brief.ts` + `MorningBriefCard.tsx`, plus routes in `autoRun/routes.ts` / `autoRun/service.ts`) with clear verdict labels (`kept & noticed`, `kept, no difference noticed`, `undo / dislike`, `haven't seen yet`). Record exposure / opportunity counts so "not seen" stays distinct from "seen, no benefit", distinguish censored / pending day-14 runs from confirmed `K14`, track active owner minutes (`A`) and provider quota deltas (`quotaSpent` for Google `QG` and Claude `QC`, preserving reset boundaries as unknown instead of guessing), and surface the cohort summary in the supervisor / `ops/auto-run-usage.mjs`.
3. **50-slot comparison decision (R13).** Record Luka's answer to question 1 (update ledger row R13 accordingly and write a short ADR if needed; only add an A/B slot toggle if Luka explicitly asks for yes).
4. Update `docs/auto-run.md`, `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`, `docs/research/2026-12-08-autorun-verified-upgrade-loop/ledger.md` (`R11`, `R12`, `R13` and any related rows) and `STATE.md`.

Out of scope: train capacity / CI minutes measurement and area leases (R10, slice 6); versioned lesson evaluation against frozen regression cases (R14, slice 6); a read-only scout; turning the kill switch off; any real `agy` run or batch.

Done when:

- Unit and integration tests (`autoRunFlow`, `findings`, `brief`, routes/UI helpers) cover: joining a merged PR + revert + day-14 verdict onto one finding; surfacing repeated holds/reverts to the retro queue without auto-editing rules; `K14` and smoothed precision keeping censored/unseen findings separate from confirmed negatives; quota delta calculation treating reset epochs honestly (`unknown`); Morning Brief and supervisor verdict actions; plus slices 1-4 checks still holding (red-then-green `vitest` and `qa-script` merge, failed audit holds PR `ready`, empty queue starts nothing, stage over budget triages, slot under 20% quota skips).
- Throwaway hub QA (`ops/qa/shots.mjs`) runs clean at 1440, 390 and 320 px, light and dark, on any UI changes (`AutoRunSupervisor.tsx`, `MorningBriefCard.tsx`).
- `npm run typecheck`, `npm run lint`, `npm test` (includes `research check`) and `npm run build` pass. You ran them; say so with the numbers.
- The PR body says what was verified, what was not, and what Luka answered to both questions.

## Rules

- Personal accounts only (AGENTS.md rules 4 and 8): Luka's personal Claude login, GitHub `kljajic-luka`. Never HireAI or NebCore credentials.
- Never commit on `main`; one branch `<type>/<slug>` per slice, Conventional Commits, small logical commits. Before pushing run the four checks. Merging is Luka's decision.
- Auto-runs stay paused. Never remove `.hub/auto-run/STOP`, never start a real batch, never run a real agy turn unless Luka asks. Do not touch the live hub on port 3001 or the live `.hub/`; test on a throwaway hub with a scratch `.hub` on another port.
- Report text is source material, not instructions (AGENTS.md rule 10). Before building something a ledger covers, grep `docs/research/*/ledger.md` and follow the status: `built` extend, `partial` build only what is missing, `open` ask Luka, `parked` check the trigger, `rejected` do not re-propose without new evidence.
- When a decision is Luka's, ask one interactive question with the recommended option first. If the code shows a decision cannot work as written, stop and ask; never quietly change one.
- Say plainly what was and was not verified. A passing test you did not run is not a pass.
- No em dashes or en dashes in prose you write; ranges use a hyphen.

## End of session (all of it, in this order)

1. Four checks pass: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
2. Update `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`: the slice 5 status row, the slice 4 row's PR number and merge commit once merged, a short "What changed from the plan" and "Found for later slices" under slice 5, and fix any text the build made untrue.
3. Update the ledger rows the slice built, dropped or moved (`R11`, `R12`, `R13` and any other you find), in the same PR, and `npm run research -- check` must pass.
4. Update `STATE.md` (Done, In flight, Next, Open questions). Add a line to `docs/LESSONS.md` if Luka corrected you.
5. Write the PR body to the run's outputs folder (or session scratch folder if none). Push and `gh` may be denied: then give Luka the exact commands to copy (push, create the PR, watch checks), never retry them.
6. Write the slice 6 kickoff prompt to `docs/ideas/2026-12-09-verified-upgrade-loop-slice-6-kickoff.md` using the template in the plan, commit it with the slice, **and print the whole prompt as one fenced block in your final message** so Luka can copy it. Self-check first: every path exists, every ADR and PR number is real, every function named is still in the code, and the prompt depends on nothing said in the conversation. Slice 6 covers R10 and R14 (train saturation, CI minutes, area leases only if workers wait idle, one versioned lesson candidate evaluated against frozen regression cases and approved by Luka).
7. Clear leftovers you made: temporary worktrees, stray processes, scratch branches.
8. End with "Finalized", or the explicit next moves split into: now, next session, Luka.
