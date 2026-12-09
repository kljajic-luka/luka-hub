# 0034. Auto-run outcome measurement and R13 skip: decisions from slice 5

- Date: 2026-12-09
- Status: Accepted (built in slice 5 of the verified upgrade loop; auto-runs stay paused)
- Deciders: Luka (2 interactive answers), Antigravity
- Amends: ADR 0032 (closes report items R11, R12, and R13)
- Plan: [docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md](../ideas/2026-12-09-verified-upgrade-loop-execution-plan.md)

## Context

Slice 5 connects every autonomous run end to end (`selected -> reproduced -> fixed -> proved -> reviewed -> merged -> kept/noticed`), feeds reversals and repeated holds into the session retro for review, exposes day-14 verdicts alongside exposure and pool-cost denominators, and resolves whether to run the report's blocked 50-slot A/B experiment (R13).

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | 50-slot A/B comparison (R13) | **No: skip the 50-slot A/B comparison.** Arm A would need a safety-adjusted rebuild of the unverified old loop, and 25 slots per arm only detect gross differences. Measure real cohort `K14` yield and cost denominators locally in `OutcomeStore` and `ops/auto-run-usage.mjs`; do not add an A/B toggle. |
| 2 | Day-14 verdict surface (R12) | **One tap on the receipt card and in the Morning Brief.** Finished receipt cards in Auto-runs (`AutoRunSupervisor.tsx`) and the 07:15 Morning Brief (`MorningBriefCard.tsx`) show four one-tap verdicts (`kept & noticed`, `kept, no difference noticed`, `undo / dislike`, `haven't seen yet`) backed by `POST /api/findings/:id/verdict`. |

## Defaults taken without a question (Luka can override any)

- **Censored and unseen outcomes stay distinct:** Merged fixes younger than 14 days count as `pendingCensored`, mature merges rated `not_seen` or left unrated count as `unknownMature` (`lowerBound..upperBound`), and smoothed precision `(confirmed + 1) / (matureLabeled + 2)` excludes both censored and unseen findings instead of treating silence as positive or negative signal.
- **Quota resets and missing snapshots stay honest (`reset` / `unknown`):** `quotaDelta` (`apps/server/src/autoRun/quota.ts`) separates weekly pool quota (`QG` Google, `QC` Claude) from 5-hour windows and marks any `usedFraction` drop or `resetsAt` epoch shift (> 60s) as `reset` rather than interpolating across a reset boundary.
- **Retro link queues candidates without silently editing rules:** Reverts, partial reversals, `undo_dislike` verdicts, `>= 2` holds/failures/breaches on one finding, or `>= 2` distinct held findings on one journey enqueue a deduplicated `review_items` entry (`autoRunOutcome: true`) via `syncAutoRunOutcomeToRetro` (`apps/server/src/retro.ts`). No rule or prompt file changes without Luka's approval.
- **Exposure and active owner time (`A`):** UI visits log route exposure (`POST /api/findings/exposure`, client-deduped over 30-minute windows) on matched merged findings so unvisited routes (`haven't seen yet`) stay separate from visited ones with no visible benefit. Active owner time pauses after 30s idle or when hidden (`createAttentionTimer`) and accrues manual review actions (`seen`, `steer`, `discard`, `revert`, `verdict`), excluding CI wait.
- **Empty slots remain in the denominator:** `auto_run_slot_requests` records `started`, `empty_queue`, and `skipped` slot attempts so `K14 / requested slot` does not hide idle polls.

## Consequences

- Ledger rows R11 and R12 move to `built`, R13 moves to `rejected` (documented here), and R05 no longer lists missing Claude review token capture (already wired via `ReviewerUsage`).
- Slice 6 can focus strictly on R10 (train capacity and CI minutes, adding area leases only if workers wait) and R14 (owner-approved versioned lesson candidates evaluated against frozen regression cases with rollback).
