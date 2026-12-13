# 0017. `/btw` side questions: fast-model catalog, no-tool mode, structured cards

- Date: 2026-12-06
- Status: Accepted
- Deciders: Luka, Claude Code (diagnosis, build, live verification on both agents)
- Amends: ADR 0010 (`/btw` side-channel)

## Context

`/btw` answered poorly:

- An Antigravity question returned raw error JSON. The hub asked `agy` for `--effort low` on the saved orchestrator model (`gemini-pro-orchestrator-neon`), which has no effort levels, so `agy` rejected the call and its stdout became the answer.
- Instant chips (What's it doing? / Is it stuck? / Summarize so far) printed raw tool dumps such as ``Ran 3 tool steps (`run_command` (git worktree list && echo ...) → ...)``.
- Claude side questions still loaded claude.ai connectors (Gmail, Calendar, Docs): `--tools ""` only removes built-in tools.

## Decision

1. **Fast model comes from the real catalog.** `resolveFastBtwModel` reads `agy models` (via `AccountsService.modelCatalog`). It uses the saved model at its lowest effort if it has levels, and maps an orchestrator to a levelled Gemini sibling. It never sends `--effort` to a model without levels. Claude uses Haiku at low effort.
2. **Side-question mode.** `AgentRequest.sideQuestion` makes Claude run with `--tools "" --strict-mcp-config --no-session-persistence` (no tools, no connectors, nothing saved) and `agy` run in read-only ask mode. No conversation is created and nothing in the DB changes.
3. **Failures never leak raw output.** `agyFailedRunText` extracts the `response` field from a failed `agy` run. `friendlyBtwError` turns the cause into one human sentence. The route returns `{status:"error", error, errorDetail, card}` with a "Meanwhile, from the live run" card.
4. **Instant answers are structured cards** (verdict, headline, facts, steps) built from live run events at zero quota. Tools are classified for both agents and shell commands are summarised ("git worktree list (+1 more)"); identical finished steps fold into ×N.
5. **Model answers follow a strict prompt:** direct answer first, up to three bullets, under 110 words, grounded only in the run log.
6. **Answer agent is selectable** (Claude / Antigravity toggle, persisted), with fallback to the other agent and an "Ask <other> instead" action on failure.
7. **Per-thread history store** (`btwHistory.ts`, external store). The panel mascot and the roaming dock share one history, an answer still lands after the popover closes, Cancel aborts the request (and kills the agent process), and the popover stays open across panel remounts.

## Consequences

- Measured live: Claude Haiku/low about 4.5-5.5s, Antigravity Gemini 4 Neon/low about 7.5-9.7s, with the orchestrator still the saved selection.
- The fast-model choice depends on the `agy models` output format; with no catalog the hub sends no model flag rather than guessing.
- `npm run lint` scans gitignored `.claude/worktrees/**` copies locally (a service worker there trips `no-undef`); CI is unaffected. Not changed here.

## Amendment (2026-12-13): side questions leave plan mode

In `--permission-mode plan`, Claude Code 2.1.340 answers `--model haiku` with Sonnet 5.5, so side questions, thread names, the Tidy up card and the other Haiku side calls ran on Sonnet. A Claude side question now runs in `dontAsk`, like a persona (anything not pre-approved is denied), still with `--tools ""` and no connectors. Ask-mode turns in a thread stay in `plan`.
