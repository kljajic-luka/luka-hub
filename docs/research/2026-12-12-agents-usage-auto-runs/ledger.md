# Agents, usage and auto runs: how to switch agents mid-thread, keep prompt caches warm, and route background auto runs

- Report date: 2026-12-12
- Run: by hand in the Gemini app (Deep Research), [chat](https://gemini.google.com/u/3/app/56a8de4377831b57). The report is in Serbian; rows are in English.
- Drafted by hand from the report's recommended approaches and its closing decision list (the report has no claims table). Every row starts as open until Luka decides.
- Related: handoff rows in [2026-12-09-agents-seamless-handoff](../2026-12-09-agents-seamless-handoff/ledger.md), auto-run rows in [2026-12-08-autorun-verified-upgrade-loop](../2026-12-08-autorun-verified-upgrade-loop/ledger.md).

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| AU01 | Switching provider mid-thread: build a deterministic five-part handoff packet locally from an event-sourced SQLite thread with no LLM call (goal and verbatim decisions, real git state, budgeted tail without foreign thinking signatures, images re-attached as content blocks, a `hub_read_thread` MCP tool for older history); keep the native session when only the model or effort changes within one provider. | open | Report Problem 1, recommended approach (option A); builds on T3 Code's Orchestration V2. Not checked against the code yet. |
| AU02 | Normalize interactive questions from every agent (Claude AskUserQuestion, Codex requestUserInput, the Antigravity picker) into one decision card stored as an immutable `decision` event, with an "answer and switch to Codex" action. | open | Report Problem 1, recommended approach. Not checked against the code yet. |
| AU03 | Store a per-provider binding pointer (`synced_up_to_event_id`) so returning to an earlier agent (A → B → A) replays what happened on B, inject the handoff exactly once when the first message after a failover is edited, and account for Claude Code's native auto-continue at usage limits. | open | Report Problem 1, critical edge cases (t3code #54104, #49251). Not checked against the code yet. |
| AU04 | Keep a pre-warmed shared `codex app-server` and `agy acp` process so a switch is one local JSON-RPC call, with an optimistic UI and a quiet transition marker in the timeline. | open | Report Problem 1, recommended approach. Not checked against the code yet. |
| AU05 | Offer an optional handoff-granularity shortcut (decisions only, condensed transcript, transcript with thinking, full transcript with tools) on top of the default packet, never as a modal on every switch. | open | Report Problem 1, option C (Farero compact modes, T3 #50565). Not checked against the code yet. |
| AU06 | Replace a uniform keep-alive with a provider-aware adaptive daemon: Claude Code gets a 1h main-thread / 5m subagent cache TTL, live cache telemetry and a ping at TTL − 5 min through an isolated non-persisted fork; Codex is not pinged for the first 25 minutes, then gets a minimal-effort turn on the same thread followed by `thread/rollback(1)`; consumer Antigravity is never pinged, only measured. | open | Report Problem 2, recommended approach; break-even chart in fig-01. Not checked against the code yet. |
| AU07 | Guard keep-alive with a telemetry kill switch (stop when a ping returns 0 cached tokens), OS presence and screen-lock detection, a hard cap at the break-even pause, and no keep-alive for subagents. | open | Report Problem 2, recommended approach. Not checked against the code yet. |
| AU08 | Use pre-expiry idle compaction or a handoff snapshot a few minutes before the cache expires as a complement to pinging. | open | Report Problem 2, option C. Not checked against the code yet. |
| AU09 | Cut usage with a stable prompt prefix and deferred MCP tool loading, late batched masking of old tool outputs, effort changes instead of mid-thread model downgrades, side questions that don't enter the main history, direct shell commands, and a CLAUDE.md under 200 lines. | open | Report Problem 2, usage reductions beyond keep-alive; fig-02. Not checked against the code yet. |
| AU10 | Don't adopt viral CLI output compressors such as RTK: an independent JetBrains A/B test measured 7.6% higher cost at low effort and no saving at high effort. | open | Report Problem 2, usage reductions beyond keep-alive; fig-02. Not checked against the code yet. |
| AU11 | Auto runs: a durable SQLite queue with separate `jobs` and `attempts` tables, an ordered routing chain across providers, budgets (max turns, max quota share, stall timeout) and explicit states, with workers in the local daemon rather than the UI window. | open | Report Problem 3, recommended approach (OpenAI Symphony SPEC.md, Stokowski); fig-03. Not checked against the code yet. |
| AU12 | Fix the silent Start button: write `queued → preflight` optimistically, preflight the binary, sign-in, git repo, worktree and quota, capture stdin/stdout/stderr into the job log, resolve the GUI PATH, and pass explicit headless permission flags. | open | Report Problem 3, diagnosis (six causes). Not checked against the code yet. |
| AU13 | A live quota broker that reads each CLI's own telemetry (Codex `account/rateLimits/read`, Claude Code rate limits, `agy usage`), skips exhausted providers before dispatch and fails over mid-run with a WIP commit and a handoff. | open | Report Problem 3, recommended approach. Not checked against the code yet. |
| AU14 | Give every auto run its own `auto/<slug>` branch and worktree, copy-on-write clones of `node_modules` and build caches, isolated ports and a repo `WORKFLOW.md`. | open | Report Problem 3, recommended approach. Not checked against the code yet. |
| AU15 | Gate every auto run with an independent verifier (tests and review), safety stops, and asynchronous escalation of questions and permissions to an attention inbox. | open | Report Problem 3, recommended approach. Not checked against the code yet. |
| AU16 | Desktop shell: Tauri 2 with a Rust daemon over a disciplined Electron with a Rust core, Zed GPUI, or a native Swift shell with a web view. | open | Report UI section, desktop stack table. Not checked against the code yet. |
| AU17 | Zero-latency feel: a local-first store with optimistic writes, frame-batched streaming rendered with Streamdown, and `@pierre/diffs` for diffs. | open | Report UI section, zero-latency engineering. Not checked against the code yet. |
| AU18 | Keyboard-first instrument design: a Cmd+K palette for every key action, an attention-first sidebar grouped by where you are needed, and a per-thread telemetry bar with a cache countdown ring. | open | Report UI section, design language. Not checked against the code yet. |
| AU19 | Antigravity in v1: decide between `agy acp` only with no keep-alive, or the Gemini API credits included in the Google AI plan for background auto runs. | open | Report decision list, item 4. Not checked against the code yet. |
| AU20 | Quota failover mode: one-click confirmation with a handoff preview in interactive threads, fully automatic with a WIP commit in background auto runs. | open | Report decision list, item 5. Not checked against the code yet. |
| AU21 | Before coding keep-alive, smoke-test it on the installed CLI versions (Claude fork keeps over 90% cache reads without touching the parent; Codex minimal turn plus rollback keeps the cache). | open | Report decision list, item 3. Not checked against the code yet. |
| AU22 | First walking skeleton: fix Start with the daemon's `queued → preflight → provisioning → running` states and live output and quota for all three CLIs, and prove a cross-agent handoff, before UI polish. | open | Report decision list, item 6. Not checked against the code yet. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Claude Code interactive subscription sessions wait for the 5-hour limit reset and auto-continue (since v2.1.234) | 2026-12-12 | 2027-03-12 |
| Changing effort keeps the prompt cache on Claude 5.5 / Fable 5.1+ and on Codex (since 2026-10-24) | 2026-12-12 | 2027-03-12 |
| `claude -p` without a permission flag starts in Manual mode and blocks on stdin (v2.1.302+) | 2026-12-12 | 2027-03-12 |
| Consumer Antigravity's implicit cache drops sharply after a 25–60 s pause on Gemini 4 Neon and Carbon | 2026-12-12 | 2027-03-12 |
| JetBrains A/B test (July 2026): RTK costs 7.6% more at low effort, 0% saving at high effort | 2026-12-12 | 2027-06-12 |
