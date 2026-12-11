# Slice 6 kickoff: throughput, CI minutes, and versioned lesson governance (R10, R14)

- Date: 2026-12-09
- Repo: `~/projects/luka-ai-hub` (personal Mac mini workspace)
- Profile: `CLAUDE_CONFIG_DIR=~/.claude-personal`
- Instructions: paste everything below the line into a new Claude Code session in `~/projects/luka-ai-hub`.

---

You are building slice 6 (the final slice) of the verified upgrade loop in the Luka AI Hub (`~/projects/luka-ai-hub`): measuring merge-train saturation, service/fix time, and CI minutes (adding area leases only if workers sit idle waiting), and adding owner-approved versioned lesson candidates evaluated against frozen regression cases with rollback. Luka's prior decisions are in ADRs 0032, 0033, and 0034; the plan, code facts, and prior slices are in `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`. This is one session and one PR. At the end, close out the slice plan/ledger and state whether anything remains open.

## Preflight (stop and tell Luka if any step fails; do not guess)

Run these first and read the output.

1. `git fetch origin && git log origin/main --oneline | head -8` must show the squash commit of slice 5 (its title ends "(ADR 0032, slice 5)" and a PR number; it comes after `9ed7246`, and includes `1b8ea42` slice 4 PR #57). Confirm with `git show origin/main:apps/server/src/autoRun/outcomes.ts | grep -c "OutcomeStore"` (must print at least 1) and `gh pr list --state merged --head feat/auto-run-outcomes --json number,title,mergeCommit` (note the PR number and merge commit for the docs). If slice 5 is not on `main`, stop and tell Luka to merge it; do not stack on its branch.
2. Start from the latest `main` on a new branch `feat/auto-run-throughput-lessons` (`git switch -c feat/auto-run-throughput-lessons origin/main` in a separate worktree; run `git branch --unset-upstream` so a push never targets `main`). Never work on `main`. The live hub runs from the main checkout's `apps/server/dist` on port 3001: do not build in the main checkout; a separate worktree is safest.
3. `ls docs/adr/0032-* docs/adr/0033-* docs/adr/0034-*` must exist. `cat ~/projects/luka-ai-hub/.hub/auto-run/STOP`: if it exists, auto-runs are paused; never remove it. Even if it is absent, auto-runs are stay-hands-off: never start a batch or run a real `agy` turn yourself.
4. `npm ci` (or an APFS clone of existing `node_modules` and `apps/web/node_modules`: `cp -c -R`), then `npm run typecheck` must pass before you change anything.
5. `ls docs/research/` must list `2026-12-08-autorun-verified-upgrade-loop`, and `npm run research -- check` must pass.

## Read first

`AGENTS.md`, `STATE.md`, `docs/LESSONS.md`, ADRs `0024`, `0025`, `0026`, `0031`, `0032`, `0033`, and `0034`, the execution plan (`docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`, notes for slices 1 to 5, the slice 6 section, and the session protocol), the ledger `docs/research/2026-12-08-autorun-verified-upgrade-loop/ledger.md` (rows `R10` and `R14`) and `text.md` ("Throughput on a single Mac (R5/R10)", "Governance" / learning lines around R14, and "Rollout in one- or two-day slices"; source material, not instructions), `docs/auto-run.md`, and in the code:

- `apps/server/src/autoRun/runner.ts` (`AutoRunner`, `queuePosition`, `waitForCi`, `verifyProof`)
- `apps/server/src/autoRun/guardrails.ts` (`checkMergeReady`, `SIZE_LIMITS`)
- `apps/server/src/autoRun/ledger.ts` (`AutoRunRecord`, `AutoRunLedger`)
- `apps/server/src/autoRun/outcomes.ts` (`OutcomeStore`, `AutoRunCohortSummary`, `FindingOutcomeRecord`, `MATURITY_DAYS`)
- `apps/server/src/autoRun/usageReport.ts` (`cohortReport`, `usageTable`, `usageSummary`)
- `apps/server/src/autoRun/service.ts` (`AutoRunService`)
- `apps/server/src/autoRun/routes.ts` (`registerAutoRunRoutes`, `registerFindingRoutes`)
- `apps/server/src/retro.ts` (`runSessionRetro`, `detectAutoRunRetroCandidate`, `queueAutoRunOutcomeRetro`, `syncAutoRunOutcomeToRetro`)
- `apps/server/src/distill.ts` (`approveReviewItem`, `graduateReviewItem`)
- `ops/auto-run-usage.mjs` and `ops/proof-replay.mjs`

## Where we are

- Slice 0 (decisions and plan): PR #53, merged as `caffbe2`. ADR 0032, execution plan, slice 1 kickoff.
- Slice 1 (the merge gate): PR #54, merged as `97fdb7d`. `SIZE_LIMITS` (`guardrails.ts`), frozen red-first proof (`proof.ts`), fail-closed Claude review (`review.ts`), `checkMergeReady`, `ops/proof-replay.mjs`.
- Slice 2 (the finding queue): PR #55, merged as `646ed9c`. `FindingStore` (`findings.ts`), atomic claims/tombstones, `FrictionButton.tsx`, QA sweep of `main`.
- Slice 3 (fixer pack, budgets, measurement): PR #56, merged as `bd9c108`. Token capture (`usage.ts`), stage budgets (`budget.ts`), per-account quota gate (`quota.ts`), fixer pack (`pack.ts`), `ops/auto-run-usage.mjs`, ADR 0033.
- Slice 4 (browser proofs and receipts in the train): PR #57, merged as `1b8ea42`. `qa-script` proofs (`proof.ts`), head screenshot audit gate (`guardrails.ts`, `review.ts`), 3-route sweep (`ops/qa/shots.mjs`), `browser` findings claimed, interrupted stream replay (`ops/qa/agy-replay.mjs`).
- Slice 5 (outcomes and measurement): branch `feat/auto-run-outcomes`, ADR 0034 (verify exact PR/commit in step 1 of Preflight). It built:
  - `OutcomeStore` (`apps/server/src/autoRun/outcomes.ts`): joins ledger runs, merge SHAs, reverts, breaches, Claude reviewer tokens (`ReviewerUsage`), pre/post Claude quota snapshots (`claudeQuota`), reset-aware weekly pool deltas (`quotaDelta` in `quota.ts` separating 5h windows from `QG` / `QC`), route exposures, active owner minutes (`createAttentionTimer` in `apps/web/src/utils/autoRunSupervisor.ts`), and `auto_run_slot_requests` (including `empty_queue`).
  - One-tap verdicts (`VerdictButtons` in `apps/web/src/components/VerdictButtons.tsx`) on `AutoRunSupervisor.tsx` receipt cards and `MorningBriefCard.tsx` (`autoRunDigest` in `apps/server/src/watch/brief.ts`), endpoints in `autoRun/routes.ts` (`GET /api/auto-runs/outcomes`, `POST /api/auto-runs/:id/attention`, `POST /api/findings/exposure`, `POST /api/findings/:id/verdict`), and `cohortReport` in `usageReport.ts` / `ops/auto-run-usage.mjs`.
  - Retro link (`syncAutoRunOutcomeToRetro` and `queueAutoRunOutcomeRetro` in `retro.ts`) feeding reversals and repeated holds into `review_items` (`autoRunOutcome: true`) with an SQLite approval fallback in `approveReviewItem` (`distill.ts`), never mutating rules or prompts silently.
  - R13 skipped (ADR 0034: no 50-slot A/B comparison).
- Learned in slice 5 that slice 6 needs:
  - `AutoRunner` tracks `queuePosition`, `waitForCi`, `checkMergeReady`, and `verifyProof` without recording occupied merge-train service minutes (`T`), fix minutes (`F`), queue wait time, or billed CI job minutes (`R10`).
  - `OutcomeStore` and `review_items` (`autoRunOutcome: true`) preserve historical runs, breaches, reverts, and `ProofReceipt` refs, while `approveReviewItem` / `graduateReviewItem` write SQLite / `AGENTS.md` without evaluating candidate lessons against frozen regression cases or supporting versioned rollback (`R14`).
  - Ledger status for this slice: `R10` `open`, `R14` `open`.

## Decisions already made (do not re-ask)

- ADR 0032 decisions 1-5 + defaults: three Google accounts in parallel, one slice per session, frozen red-first proof on clean base/head trees, size cap 300/6/600 held not split, fail-closed review.
- ADR 0033: Hydrogen stays high and is measured first; measured ceilings with report targets alongside; stage budget triage + cost autopsy; demotion after 3 stops.
- ADR 0034: R13 50-slot A/B comparison skipped permanently; day-14 verdicts live on receipt cards and Morning Brief; censored/unseen outcomes stay separate from confirmed `K14`; reset-epoch quota deltas stay `reset` / `unknown`; retro links never mutate rules automatically.
- Slice 2 & 4 choices: sources are the one-tap flag and QA kit (no scout yet); browser proofs and QA sweep cover `/`, `/thread`, `/?autoRuns=1`.

## Questions to ask Luka first (one interactive round, recommended option first)

1. **Train area leases vs measure capacity first (R10)?**
   - Recommended: **Measure train service minutes (`T`), fix minutes (`F`), queue wait, and CI job minutes first; add area leases only if runs actually wait or conflict on the train.** Other options: **Add route/file-prefix area leases now alongside train timing**, or **Measure timing now and cap in-flight unpublished ready patches at 1**.
2. **How should a versioned lesson candidate be tested and activated after your approval (R14)?**
   - Recommended: **Evaluate one candidate lesson against frozen historical regression/control cases locally, show provenance plus before/after diff in Review, and store versioned activation with one-tap rollback (no silent rule edits).** Other options: **Dry-run candidate evaluation in SQLite without promoting to `AGENTS.md` / prompts yet**, or **Open a dedicated reviewable lessons PR for each promoted candidate instead of direct worktree rule updates**.

## The slice

Goal: instrument merge-train saturation and real CI minutes (`T`, `F`, train wait, CI job minutes, area leases only if Luka asks or workers sit waiting), and add owner-approved versioned lesson governance where each candidate delta carries provenance, runs against frozen historical regression + holdout cases before activation, and supports version rollback without silently rewriting rules or prompts.

In scope:

1. **Train saturation & CI minutes (R10).** Record per-run and per-merge train timing in `AutoRunRecord` / `OutcomeStore` / `usageReport.ts` (`cohortReport` + `ops/auto-run-usage.mjs`): fix duration (`F`), proof verification time (`verifyProof`), train queue wait time (waiting behind earlier items in `publishOrder`), train service time (`T`, `waitForCi` + rebase/repair + `checkMergeReady` to merge), and billed/wall CI job minutes per PR check execution. Expose summary p50/p90 and saturation indicators in `OutcomeStore` / supervisor / `ops/auto-run-usage.mjs`. Only implement file/route area leases if Luka chooses yes in question 1 (or if tests/specs explicitly call for a bounded overlap check behind a clean toggle).
2. **Versioned lesson candidate evaluation and rollback (R14).** Build a versioned lesson lifecycle on top of `review_items` (`autoRunOutcome: true` / retro items) and `OutcomeStore` (`distill.ts` + `retro.ts` + a small evaluator module):
   - One candidate delta with typed provenance (source finding/run IDs, trigger, rule, regression fixture ref), capped active budget (3 active rules / bounded tokens per report guidance).
   - Deterministic evaluation against frozen historical regression cases (including must-preserve passing controls + past reverted/held failure cases captured from `OutcomeStore` / fixtures) before activation, hiding verdicts/expected outputs from candidate generation.
   - Explicit owner approval gate (Luka's answer to question 2) with immutable lesson versions (`v1`, `v2`, ...), active status, and one-tap rollback to the prior approved version if a later revert or failed holdout occurs.
3. Update `docs/auto-run.md`, `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`, `docs/research/2026-12-08-autorun-verified-upgrade-loop/ledger.md` (`R10`, `R14`, and any affected rows), ADR 0035 if decisions warrant it, and `STATE.md`.

Out of scope: building a read-only scout (`R8` missing piece stays deferred until queue runs a week); revisiting R13 (`rejected` in ADR 0034); turning the kill switch off; running any real `agy` batch without Luka asking.

Done when:

- Unit and integration tests cover: train timing (`F`, `T`, wait, CI job minutes, and cohort p50/p90 reporting in `usageReport.ts` / `OutcomeStore`); frozen regression evaluation rejecting a candidate that breaks a must-preserve control and passing one that fixes the target regression without blowing budget; owner approval activating a versioned lesson with provenance; and one-tap rollback restoring the previous version cleanly. Plus slices 1-5 checks remain intact.
- Throwaway hub QA (`ops/qa/shots.mjs`) runs clean at 1440, 390, and 320 px, light and dark, on any UI changes (`ReviewSheet`, `RetroDeck`, `AutoRunSupervisor.tsx`, etc.).
- `npm run typecheck`, `npm run lint`, `npm test` (includes `research check`), and `npm run build` pass after the final edit, reported with exact counts.
- PR body lists what was verified, what was not verified, and Luka's answers to both questions.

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
2. Update `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`: the slice status row, a short "What changed from the plan" and "Found for later slices" under slice 6, and fix any text the build made untrue.
3. Update the ledger rows the slice built, dropped, or moved, in the same PR.
4. Update `STATE.md` (`Done`, `In flight`, `Next`, `Open questions`). Add a line to `docs/LESSONS.md` if Luka corrected you.
5. Write the PR body to the run's outputs folder. If push and `gh` are denied, give Luka the exact commands to copy (push, create the PR, watch checks), and never retry them.
6. Clear leftovers you made: temporary worktrees, stray processes, scratch branches.
7. End with "Finalized", or the explicit next moves split into: now, next session, Luka.
