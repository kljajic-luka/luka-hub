# 0031. Auto-run redesign: first decisions

- Date: 2026-12-08
- Status: Accepted (pause in effect; the new merge gate is not built)
- Deciders: Luka (3 interactive answers), Claude Code
- Amends: ADR 0026 (when a run may merge; the three lanes are on hold)

## Context

Luka's view after the first day of auto-runs: three fixed topics are the wrong guidance for small agents. The audit (`docs/ideas/2026-12-08-auto-run-loop-audit.md`) agrees: a lane is a theme, not a problem, and a run grades its own success. A deep research session (`docs/ideas/2026-12-08-auto-run-loop-research-prompt.md`) informs the rest of the redesign.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Merge gate | A run merges on its own only with **a check that fails without its change and passes with it**. Anything without one waits for Luka. This comes on top of today's guardrails and `verify`. |
| 2 | Size limit | **Open.** The research is asked whether a line limit should exist at all and, if so, what number. 800 lines stays in code until then. |
| 3 | Until the redesign | **Auto-runs are paused** with the kill switch (`.hub/auto-run/STOP`), on since 2026-12-08. |

## Consequences

- The gate is a decision, not code yet. If the kill switch is turned off before it is built, runs merge on green `verify` as before.
- No new runs, so the 8 runs in the audit stay the baseline for the current loop.

## Open

- The size limit, where findings come from, and the shape of the loop (after the research report).
- Google's live Antigravity terms on parallel accounts (ADR 0026 risk).
