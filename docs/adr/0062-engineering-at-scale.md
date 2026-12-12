# 0062. Engineering at Scale

- Date: 2026-12-12
- Status: Accepted. Phase 1 is observation only. Enforcement requires Luka’s explicit approval.
- Decider: Luka, in the Engineering at Scale brainstorming session.
- Related: ADRs 0015, 0028, 0032, 0035, 0036, 0039, 0042, 0044, 0057 and 0058.

## Context

Luka Hub puts multiple subscriptions, agents and engineers on the same product. They need independent worktrees and a shared integration process that verifies the result on current main, coordinates dependencies and recovers from regressions. The Hub already has an Auto-Run merge train and a checkout writer queue. The [repository audit](../ideas/2026-12-12-engineering-at-scale-audit.md) maps their scopes and the other publish paths.

## Decisions

| Area | Approved direction |
| --- | --- |
| Repository boundary | Keep Luka Hub on Luka’s personal GitHub account. Protect this repository first and design the coordinator for reuse. Use GitHub’s native merge queue when available. Otherwise use one automated coordinator, enforced by GitHub with strict branch checks. |
| Integration | Check PRs in parallel and integrate one ready PR at a time. Pass unrelated work around conflicts and blockers. Merge verified routine changes automatically. Require Luka’s approval for credentials, permissions, data-loss risks and merge policy. |
| Coordination | Record goal, owner, modules, branch, worktree and dependencies automatically. Discover external PRs with GitHub and show missing context. Warn on overlapping work. Block explicit unmet dependencies and competing changes to the same contract. |
| Handoffs | Move toward unique per-session handoffs and one automated writer that maintains `STATE.md` and its archive in merge order, within the ADR 0042 limits. |
| Architecture | Introduce feature modules incrementally and keep large entry points focused on wiring. Define API contracts once. Use backward-compatible migrations and consumer tests. Block new cycles, forbidden imports and incompatible API changes. Warn about excessive file growth and wide ordinary PRs. |
| Verification | Run typecheck, lint, test, build and craft on the proposed integration result. Require regression tests for fixes and targeted UI or contract evidence where applicable. Keep independent AI review optional outside Auto-Runs. Preserve every existing Auto-Run guard, including its independent proof and review. |
| Repair and recovery | Give the originating agent up to two automatic repairs and escalate unresolved cases to Luka. When main breaks, pause ordinary merges, confirm the failure and prepare and test a recovery PR. Require Luka’s explicit approval before it merges. |
| Status and learning | Put integration status in each thread and show one shared queue in Hub. Notify Luka for decisions or broken main. Track queue waits, integration duration, conflicts by file, repair attempts, CI usage, regressions and recovery. Recommend improvements when patterns repeat. |
| Rollout | Start with a read-only observer and compare its decisions to GitHub activity. Keep the existing PR workflow and Auto-Run train in effect during observation. Require Luka’s approval to enable enforcement. |

## Phase 1

The opt-in observer reconciles GitHub snapshots and records decisions locally. Its proposed integration slot applies to one observed base. The state machine requires immutable commit provenance, trusted local metadata, and exact candidate evidence. Observations alone grant no authority to set checks, repair, publish or merge. ADR 0015 and 0039 govern the current publish workflow, with actual settings documented in the audit. ADR 0028, 0032 and 0057 continue to govern Auto-Runs. The [phased plan and Phase 2 kickoff](../ideas/2026-12-12-engineering-at-scale-plan.md) define the cutover and rollback prerequisites.
