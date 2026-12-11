# ADR 0035: Auto-run throughput timing and versioned lesson governance (slice 6)

- Date: 2026-12-09
- Status: Accepted
- Deciders: Luka
- Related: ADR 0025 (session retro), ADR 0032 (verified upgrade loop), ADR 0033 (token/budget/quota measurement), ADR 0034 (outcomes, K14 yield, retro links)

## Context

Slice 6 is the final slice of the six-slice verified upgrade loop (`docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`), closing recommendations `R10` and `R14` from `docs/research/2026-12-08-autorun-verified-upgrade-loop/ledger.md`.

Before implementing, two decisions were needed:

1. **Train area leases vs measure capacity first (`R10`):** Should the merge train enforce file/route area leases now, or measure actual fix/train saturation and CI minutes first?
2. **Versioned lesson testing and activation (`R14`):** How should candidate lessons from Retro/outcomes be evaluated and promoted with owner approval?

## Decisions

### 1. Measure `T`, `F`, queue wait, and CI job minutes first; add area leases only if runs wait or conflict (`R10`)

- Instrument per-run fix active duration (`F`), proof verification time (`verifyProof`), train queue wait time (behind earlier items in `publishOrder`), train service time (`T`, from entering publish head through `waitForCi`, rebase/repair, `checkMergeReady`, and merge), and per-check CI job wall/billed minutes (using GitHub Linux whole-minute billing `Math.ceil(wallMs / 60_000)` with `0` for `SKIPPED` checks and a `waitForCi` fallback when check timestamps are unavailable).
- Compute cohort p50/p90 summaries, queue saturation indicators, and `recommendAreaLeases` in `apps/server/src/autoRun/throughput.ts` (`summarizeThroughput`), persisted in SQLite (`OutcomeStore`) and reported via `cohortReport` (`ops/auto-run-usage.mjs`), `GET /api/auto-runs/outcomes`, and supervisor UI cards.
- Do not add file/route area leases yet; add them only if real-world cohort runs show workers waiting on or colliding in the merge train.

### 2. Evaluate locally on frozen cases, show provenance + diff in Review, activate versioned with 1-tap rollback (`R14`)

- Implement `LessonGovernanceStore` (`apps/server/src/autoRun/lessonGovernance.ts`) backed by SQLite tables `lesson_eval_cases`, `lesson_versions`, and `lesson_feedback_log`.
- Blind candidate generation (`redactCasesForGeneration`) by withholding ground-truth verdicts and control assertions when building the Retro writer prompt (`apps/server/src/retro.ts`).
- Enforce single-delta candidate limits (`MAX_SINGLE_RULE_CHARS = 320`) and an active rule budget (`MAX_ACTIVE_LESSONS = 3`, `MAX_ACTIVE_LESSON_TOKENS = 500`), evaluating each candidate deterministically against built-in and workspace frozen historical regression + holdout controls (`collectFrozenCases`, `evaluateCandidate`).
- Fail closed (`409`) on `approveReviewItem` if frozen evaluation fails; when approved, activate an immutable versioned record (`v1`, `v2`, ...) storing provenance and `priorActiveIds`, and inject matching active lessons (capped at 3) into `buildFixerPack` (`apps/server/src/autoRun/pack.ts`).
- Surface provenance, evaluation pass/fail status, before/after diff, live Re-evaluate (`POST /api/review-items/:id/evaluate`), and 1-tap Rollback (`POST /api/lessons/versions/:id/rollback`) in `RetroDeck` and `DistillReviewSheet`, updating worktree rule/lesson files cleanly via `removeRuleOrLessonLine`.
- Track post-activation outcome feedback idempotently (`recordOutcomeFeedback` keyed by run ID + kind) so later reverts or negative verdicts mark contradictions and recommend rollback without ever mutating rules automatically.

### Defaults recorded during implementation

- **Read-only CLI safety (`ops/auto-run-usage.mjs`):** All SQLite schema creation and `ensureColumn` migrations run exclusively in `HubDatabase.migrate()` (`apps/server/src/db.ts`) so `OutcomeStore` and usage scripts continue opening `.hub/hub.sqlite` read-only safely.
- **No synthetic `agy` turns or unrequested leases:** Auto-runs remain paused behind the kill switch until Luka turns them on and runs a real cohort batch.

## Consequences

- `R10` and `R14` move to `built` in `docs/research/2026-12-08-autorun-verified-upgrade-loop/ledger.md`.
- `B10` (parallel file-scope leases) stays `open` in `docs/research/2026-12-08-strategy-ai-native-blueprint/ledger.md` until real cohort metrics show train contention.
- All six planned slices of ADR 0032 are implemented locally; real-world threshold tuning and remaining deferred items (`R08` scout, first real batch measurement, Hydrogen `high` vs `medium` comparison) wait on live cohort data.
