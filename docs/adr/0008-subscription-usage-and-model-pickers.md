# ADR 0008: Subscription usage bars and model + thinking pickers

- Status: Accepted (built 2026-12-06)
- Deciders: Luka (request), Claude Code (design)
- Amends: ADR 0004 (Agent Fuel Bar), ADR 0005 (honest telemetry)

## Context

Luka asked for very visible usage progress bars for every account, showing both the 5-hour and the weekly window. The bars switch with the selected agent. He also asked for a required model picker and thinking picker for every subscription except Grok Bot.

ADR 0004/0005 forbid made-up quota percentages. Until now the hub showed only honest status labels (Ready, Rate limited until …), because no source of real numbers had been found.

## Findings (checked on this host, 2026-12-06)

| Account | Source | Cost | Shape |
|---|---|---|---|
| Antigravity (agy 1.5.25) | `agy usage --json` | none, no model turn | `command.data.groups[]` (`Gemini Models`, `Claude and GPT models`), each with `buckets[]` of `{window: "5h" \| "weekly", remaining_fraction, reset_time}`. A reset time at the epoch means the window is unused |
| Claude Code (2.1.337) | `rate_limit_event` line in `claude -p --output-format stream-json` | comes with every run | `rate_limit_info.unifiedWindows.{five_hour,seven_day}.{utilization 0..1, resetsAt epoch s, status}`. Claude Code's own status line maps the same data to `rate_limits.*.used_percentage` |
| Antigravity models | `agy models` | none | `id<TAB>label`; the id suffix is the level (`gemini-4-neon-high`). `--model gemini-4-neon --effort low` resolves to `gemini-4-neon-low` |
| Antigravity default | `agy -p "/model" --output-format json` | none (`num_turns: 0`) | `{id, label, effort}` |
| Claude default | `claude -p "/model" --output-format json` | none (local command) | "Current model: `Opus 5.5 (default)`" plus the alias list |

Claude has no read-only usage command. `/usage` is interactive only, and the stream-json docs don't document the event, but Claude Code emits it and its own UI reads it.

## Decision

1. **Only provider numbers.** Antigravity bars are live from `agy usage --json`, cached 60 s and refreshed after every agy turn. Claude bars show the last `rate_limit_event`, labelled "as of N ago" and saved in `.hub/claude-usage.json`, so they survive restarts. If a window's reset time has passed since the reading, the bar shows "—" with "reset since last reading" instead of an old number.
2. **No hidden quota spend.** Claude's "Check now" (↻) runs one tiny Haiku turn at low effort, in plan mode, under the personal `CLAUDE_CONFIG_DIR`, so a fresh event arrives. It runs only when Luka clicks, and the button's tooltip says it costs a fraction of a percent of the 5-hour limit. The hub never calls Anthropic APIs directly and never reads OAuth tokens.
3. **Picks live on the hub, not the device.**
   - `PUT /api/accounts/:agent/selection` saves the account default in `.hub/agent-models.json`. With a `threadId`, it saves the model and effort on that thread for the selected engine.
   - Thread turns pass the saved pick to the adapter for chat, hand-off, plan and chains. The Mac and iPhone read the same thread record.
   - A model with no saved pick runs on the CLI's default, and the picker shows that default.
4. **Thinking = `--effort`.**
   - Claude: `--model <alias>` (opus, fable, sonnet, haiku, opusplan) plus `--effort low|medium|high|xhigh|max`.
   - Antigravity: `--model <base id>` plus `--effort`, with levels taken from `agy models` per model. Orchestrators have a fixed level, so the picker shows "Fixed".
   - Effort is fitted to the chosen model: the highest supported level at or below the wanted one.
5. **Antigravity quota groups.** Each agy model draws from the group whose description lists it. The strip shows the group of the selected model, for example Gemini, or Claude & GPT when an agy Claude model is picked. The popover shows every group.
6. **UI.**
   - A usage strip above the composer shows the selected account with two 7 px bars, a percentage and "resets in …".
   - Model and Thinking chips sit next to the agent chip. The Thinking menu has a 5-step ladder icon per level.
   - Tapping the strip opens "Usage across accounts" (all accounts and groups). The agent menu shows mini 5h/week bars under Claude and Antigravity.
   - Bars use the text colour and turn to warn at 75% and error at 90%. This is the one place the Quiet Studio rule ("status colour only on dots") is relaxed: a quota close to its limit is the whole point of the bar.
   - The strip and pickers are hidden for Grok Bot, which has no quota windows or models.

## Consequences

- Claude's numbers can be minutes or hours old between runs. The strip always shows their age.
- If agy or Claude Code changes these formats, the parsers return nothing and the UI says "no reading" rather than guessing. Tests pin the shapes (`packages/core/test/modelSelection.test.ts`, `apps/server/test/accounts.test.ts`).
- The Claude model list is a static alias list, and the labels carry versions (Opus 5.5 …) that need updating when aliases move. Default detection is live.
- Grok model API (xAI) is pay-per-token with no 5h/weekly windows, so it is left out. It is unavailable on this host anyway.
