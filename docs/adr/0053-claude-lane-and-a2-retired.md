# 0053. Auto-runs get a Claude Sonnet lane, and the A2 Google account is retired

- Date: 2026-12-12
- Status: Accepted, implemented
- Deciders: Luka (asked for both), Claude Code (the defaults below, which Luka can override)
- Amends: ADR 0013 and 0026 (three Google accounts become two), ADR 0032 (who reviews)
- Builds on: ADR 0052 decision 5 (A2's subscription was cancelled)

## Context

Luka cancelled the subscription behind A2. Its sign-in left the hub on 2026-12-11, but the code still offered three Google slots: an empty A2 card in the supervisor and an "Add Google account" that would fill slot 2 again. Luka asked for A2 to be removed completely and for Claude, on Sonnet, to take its place in auto-runs.

## Decision

1. **A run belongs to a lane.** The lanes are A1 and A3 (Antigravity, Gemini 4 Hydrogen, high) and Claude (Claude Code, Sonnet, high, on Luka's personal login). `apps/server/src/autoRun/lanes.ts` holds them.
2. **A2 is gone as a choice, not from history.** It can't be picked, added, started, paused or steered. Old runs still read "A2". A1 and A3 keep their numbers, because the numbers are in the ledger, the database and the sign-in folders. The Claude lane is stored as slot 9.
3. **No model reviews its own work.** Sonnet keeps reviewing the Google lanes. Opus reviews the Claude lane.
4. **The Claude lane leaves room for Luka.** One subscription serves his threads, the reviews and this lane. It starts only with at least 40% of the 5-hour window and 20% of the weekly window left. When Claude says the limit is reached, the lane pauses until the window resets.
5. **An unattended Claude gets less.** No MCP servers or claude.ai connectors, no auto-memory, no pushes and no `gh`, and repository hooks run only if Luka has allowed them (ADR 0051). The runner publishes, as for the other lanes. A note in the prompt says the run's own rules win over the session-end and pull-request steps in `CLAUDE.md`.
6. **Everything else is shared:** the finding queue, the proof, the budgets, the merge train, Stop, Steer, Discard, Revert and the daily cap.

## Consequences

- Auto-runs stay paused (ADR 0031, 0032). This adds a lane; it does not start anything.
- With the hub not running, the CLI's `--local` fallback still runs the Google lanes only.
- The budgets were measured on Gemini runs. Claude counts tokens differently (cache writes count as input here), so the first runs show whether the ceilings fit.
- Opus reviews cost more of the Claude quota than Sonnet reviews. If that hurts, the review model is one line in `lanes.ts`.
