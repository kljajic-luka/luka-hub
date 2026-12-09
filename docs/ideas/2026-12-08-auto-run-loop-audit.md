# Auto-run loop: audit before the redesign

- Date: 2026-12-08
- Agent: Claude Code
- Status: Audit. The research prompt is in `2026-12-08-auto-run-loop-research-prompt.md`; first decisions are in ADR 0031.
- Sources: `apps/server/src/autoRun/`, `ops/prompts/autonomous-improvement.md`, ADRs 0026-0029, and the live ledger and `agy.log` files of the 8 runs of 2026-12-08.

## Luka's goal (2026-12-08)

Small models working autonomously on small but very meaningful functionality, UI and UX upgrades, in a loop that keeps getting better. Each agent is deterministic about the problem it finds and solves it as well as it can. Fixed topics ("Day one", "Coming back", "On the phone") are not the way. Button start with a daily count is fine for now. Later: small models at medium effort that spend little quota.

## Keep

Guardrails enforced in code, the merge train and repair turns, one worktree per run, the per-run board, the QA kit's hard failures, stop / steer / revert, the daily cap and kill switch, receipts that say what was not verified.

## Measured (8 runs, one day)

| Measure | Value |
|---|---|
| Outcomes | 6 merged, 1 held (891 lines), 1 closed as a duplicate |
| Wall time | 10-22 min; 45 min for the run steered twice |
| Tokens, single-turn run | 0.34-0.69 M input, 61-118 k output, 10-21 M cached |
| Largest step context | 275-374 k tokens |
| Tool calls / file reads | 98-156 / 54-91 |
| First code edit | after 45-82% of steps |
| Lines added per merged run | 276-774, median about 620 |

Caveat: 7 of the 8 ran before ADR 0028 (board, QA kit, repair turns), and only the last had ADR 0029's pre-merge review. No repair turn has fired yet.

## Problems, by weight

1. **A lane is a theme, not a problem.** `laneForSlot` ties the theme to the account slot. The prompt says "find a meaningful gap", "you own the product decision". "Day one" chose the kickoff-to-STATE gap three times in a day (held, merged, duplicate). The phone lane mentions the iPhone app, but `apps/ios/` is protected.
2. **Nothing proves the problem was real or is fixed.** The acceptance test is prose the run grades itself. The checks prove nothing broke. The QA hub stubs the agent CLIs, so agent-turn flows can't be exercised.
3. **Discovery is most of the cost and starts from zero.** Each run reads a 50 KB `STATE.md`, then pages through `server.ts` (4,226 lines) and `App.tsx` (4,455 lines), up to 18 read calls on one file.
4. **The upgrades aren't small.** The 800-line cap works like a target, and runs bundle several changes.
5. **No learning loop.** No verdict on merged work. ADR 0026's "1 in 5 reverted" threshold is never computed. The board remembers today and yesterday only.
6. **The reviewer is thin.** `runPreMergeReview` sends the first 12,000 characters (about 23% of #50's 52 KB diff), approves on any error, timeout or Claude 5-hour quota under 30%, and the receipt doesn't say whether it ran.
7. **Cost isn't tracked.** Token counts live only in `agy.log`; `recordAgentUsage` gets none for auto-runs. Quota share per run is unknown.

## Merge train

It solves safety, not volume. Publishing is serial, the ruleset needs an up-to-date branch, and CI runs on the PR and again on `main`. At 10-15 tiny runs a day, CI waits and Actions minutes may become the limit, so the prompt asks about batching and risk tiers.

## Accepted risk, still unread

A research report says Antigravity's terms ban running 2+ paid consumer accounts on one machine. Auto-runs run three in parallel. Luka accepted that risk (ADR 0026; ledger claim M19), but the terms were never read first-hand, and the ledger says to recheck by 2026-12-14.

## The research we already have

Three reports, each with a claim ledger, are in `docs/research/` (ADR 0030, #52).

| Report | Ledger | What it suggested | How good |
|---|---|---|---|
| Hub architecture strategy (12-06) | 10 built, 10 partial, 11 open, 3 parked, 10 rejected | Durability, security, learning loop, UI, skills | Its ledger: many blog citations, several vendor claims never verified |
| Mac mini local agent (12-07, Serbian) | 6 built, 1 partial, 3 open, 5 parked, 5 rejected | Scripts first, a 9B local model, propose-only | Led to ADR 0024; mixed sources, some `unknown_url` |
| AI-native hub blueprint (12-08) | 10 built, 8 partial, 1 open, 2 parked, 5 rejected | Closest to this topic: approved work queue, file locks, review gate, weekly cleanup, at most 3 diffs a day | Mostly built by ADR 0029; names the wrong Mac mini chip, mixes primary sources with blogs |

Judged from the ledgers, the Mac mini findings summary and the blueprint's loop sections, not a full read of all three.

- **How they come in:** `npm run research -- brief` writes the next prompt (what is built, rejected, open, expired); `add` imports the report; each recommendation gets a status checked against the code, and CI fails when a referenced piece of code disappears.
- **What that means for quality:** the ledgers make the reports useful after the fact. They don't check that a report's sources are real, so the new prompt asks for graded evidence and for the key claims to be re-verified.

The new prompt is hand-written for the auto-run loop (the generated brief covers the whole hub), reuses the brief's report-back format, adds the measured baseline and has no personal identifiers.
