# 0026. Autonomous improvement runs on all three Google accounts

- Date: 2026-12-08
- Status: Proposed (decisions taken, not built)
- Deciders: Luka (4 interactive answers), Claude Code
- Amended by: [ADR 0053](0053-claude-lane-and-a2-retired.md) (2026-12-12: lanes are A1, A3 and Claude Sonnet)
- Amends: ADR 0013 ("no silent auto-switching", one active account), ADR 0015 (merging is Luka's decision), ADR 0024 (draft PR as the furthest point; manual switcher kept)

## Context

Luka spends most of the day on his day job, so the three Google AI Pro accounts signed in to the hub (`.hub/agy-accounts/1..3`, ADR 0013) sit mostly unused. He wants them to keep improving Luka Hub on their own. Each run gets one standing prompt ("find a meaningful gap, solve it, verify it, merge the PR into main, leave a receipt"), so he can come back to a better app.

ADR 0024 already has the pieces: the Mac mini watch loop, the 07:15 Morning Brief, a dispatcher that starts `agy` in a worktree, a budget and a kill switch. What is new here is a task source that needs no input from Luka, three accounts running at once, and runs that merge their own PRs.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Accounts | **All 3 in parallel.** Each signed-in account runs its own queue at the same time, each with its own `HOME` (`resolveAccountHome`, `buildAntigravityChildEnv`). |
| 2 | Model | **Gemini 4 Hydrogen, high effort, for every step** (scout, build, verify, PR). |
| 3 | Merging | **Auto-merge when CI is green.** The run squash-merges its own PR when `verify` passes and the PR has no conflicts, then deletes the branch. |
| 4 | Volume | **3 runs a day, going up to 5** once 2 weeks of merged PRs have been useful. |

## Design

- **Task source `autonomous-improvement`** in the ADR 0024 dispatcher. It uses the standing prompt stored in the repo (`ops/prompts/autonomous-improvement.md`), never text taken from PRs, issues or web pages.
- **Claiming a topic.** Before editing, a run opens a draft PR with the `auto-run` label and a one-line claim of its topic. Other runs list the open `auto-run` PRs first and pick something else. The branch is `<type>/auto-<slug>-<account>-<yyyymmdd-hhmm>`.
- **Merge guardrails.** A run may merge only when all of these hold: the PR carries the `auto-run` label; `verify` (typecheck, lint, test, build) is green on the latest head; it is rebased on current `main`; the diff stays under a size cap; and it does not touch `.github/`, `AGENTS.md`, `CLAUDE.md`, `docs/adr/`, `.env*`, or auth/token code (`apps/server/src/auth.ts`). If any of these fail, the run leaves the PR ready and says why in the receipt.
- **STATE.md.** Runs never edit `STATE.md`, so three parallel runs don't conflict on it. The Morning Brief reads the merged `auto-run` PRs and their receipts instead.
- **Receipts.** Each run posts a short receipt as a PR comment (PR link, merge commit, what Luka will notice, how it was verified). The Brief and the phone list the day's receipts, each with a **Revert** button.
- **Kill switch and budget.** These are the ADR 0024 ones, plus a per-account daily cap. A 429, a quota warning or any account notice from Google stops that account's queue for 24 h and flags it in the Brief.

## Consequences

- **Terms risk, accepted by Luka.** ADR 0024 records, from the research report and not yet checked against the live terms pages, that Google's 2026-11-30 Antigravity terms ban automatic account rotation and parallel use of 2+ paid consumer accounts on one machine. Decision 1 is exactly that parallel use. Luka accepts that Google may restrict or close these accounts (as in ADR 0013). Read the live terms before Phase 1 goes live.
- **Quality risk.** Hydrogen is the lightest tier. The hub uses it today for narration and retro triage, not for code. With auto-merge, a shallow or wrong change reaches `main` without a person looking at it. The merge guardrails, the Revert button and the 2-week ramp are there to limit the damage. If more than 1 in 5 merged runs gets reverted, switch the build step to Neon high or fall back to ready PRs.
- **ADR 0015 / AGENTS.md rule 7** need a line saying `auto-run` PRs may be squash-merged by the run that opened them, under the guardrails above. Interactive sessions keep the old rule.
- **Branch protection.** `main` has to keep requiring `verify`, so a red PR cannot be merged even by mistake.

## Open

- Volume: does "3 a day" mean 3 in total (one per account, at the same time) or 3 per account? This ADR assumes **3 in total, one per account**.
- Does `agy models` list `gemini-4-hydrogen-high` on all three accounts? The run should fail loudly if it doesn't, not quietly use another model.
- Where do the runs work: the Mac mini only (ADR 0024 Phase 1 hardware), or the MacBook as well?
