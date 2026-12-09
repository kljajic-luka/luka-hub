# 0033. Auto-run budgets, stops and quota: decisions from slice 3

- Date: 2026-12-09
- Status: Accepted (built in slice 3 of the verified upgrade loop; auto-runs stay paused)
- Deciders: Luka (3 interactive answers in two rounds), Claude Code
- Amends: ADR 0032 (its open item "Hydrogen high or medium" and the report's budget numbers)
- Plan: [docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md](../ideas/2026-12-09-verified-upgrade-loop-execution-plan.md)

## Context

Slice 3 gives each fixer a small context pack, counts what every agent turn costs, and puts a budget on every stage. The report's numbers (160k uncached input and 24k output per attempt, 90k and 14k for the fix stage, 35 tool calls, 12 minutes) were checked against the eight runs of 2026-12-08, which ran before any of this existed: seven logged usage, with 338k to 1.1M uncached input (median 392k), 61k to 98k output (median 80k), 99 to 157 tool steps and 8 to 43 minutes. Every one of them used 2 to 7 times the report's attempt envelope, under the old prompt that read `STATE.md` first and had no pack. A ceiling at the report's numbers would have stopped all of them.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Hydrogen high or medium | **Keep high, measure first.** The old runs used one effort level, so they cannot compare the two. Each ledger record now keeps its model and effort with per-turn tokens, so the first real batch with packs can be compared with a batch at medium using `node ops/auto-run-usage.mjs`. The choice stays Luka's. |
| 2 | Where the ceilings start | **Measured start, report targets shown.** The ceilings are about 1.3 times the worst measured turn (agent turn 900k input, 130k output, 200 tool calls, 45 minutes; one attempt 1.2M and 170k, repairs inside it). The report's numbers sit next to them on the board and the supervisor card as a target that never stops anything. Tighten after the first batch with packs; one table (`budget.ts`) holds every number. |
| 3 | What a stop becomes | **Triage by what the run proved**, with checks that spend no model tokens. No valid red test: back to the queue, ranked lower. A red test that the change does not turn green: held with its worktree, the finding goes to Luka. Proof, checks and size limits hold but no result file: one short wrap-up turn writes it, then the whole gate runs as always. The gate is never weakened: a rescued run still needs a proof, green CI and a complete review. |
| 4 | Extras | **A cost autopsy on every stop** (tool calls by kind, files read most, the last step) so a stop says where the budget went, and **expensive findings sink**: each stop raises the finding's effort by one (at most 9), so it ranks lower; after 3 stops it goes to Luka. |

## Defaults taken without a question (Luka can override any)

- A slot with under 20 percent left in its limiting Gemini window (weekly or 5 hour) does not start; the others still claim. An account whose usage cannot be read starts anyway and the log says so; the pause after a Google pushback stays as it was.
- A turn's cost is the sum of its steps' usage, not the final counter, which is cumulative for the conversation (a repair would be counted twice).
- The pack is built by the runner with line patterns, not the TypeScript compiler, because the hub runs from `dist`. Its size is estimated at 4 characters per token.

## Consequences

- The shared instructions in the prompt are about 3,100 tokens, above the report's 1k preamble target. They come first and never change between runs, so the model's prompt cache can reuse them; trimming them is a later job.
- The ceilings are a runaway guard first. Until a batch with packs runs, nobody knows how much lower they can go.
- Quota headroom is per account, so one account with room still starts while another waits.

## Open

- Hydrogen high or medium: measure a batch with packs at high, then one at medium (Luka's call).
- Where the ceilings settle after the first batch with packs.
