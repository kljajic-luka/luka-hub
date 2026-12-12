# 0056. A hard $0 cap on quota prompts

Accepted 2026-12-12 at Luka's request. Supersedes the dispatch and spending confirmation in [ADR 0055](0055-subscription-window-kickoff.md).

A quota prompt requires verified current entitlement with no cancellation, including pending cancellation, and provider enforcement that the request cannot draw on paid usage, credits or API billing. An unknown answer blocks the prompt. A plan label, remaining quota, prior consent or an empty credit balance cannot authorize a turn.

## Evidence

- Claude Code 2.1.340 shows plan and past overage information. The [CLI budget](https://code.claude.com/docs/en/cli-reference) gives no hard zero-cost guarantee against [extra usage](https://support.claude.com/en/articles/12429409).
- Codex 0.175.0 exposes [account and limit snapshots](https://developers.openai.com/codex/app-server/). They cannot bind a future turn to included usage or guarantee no [credit consumption](https://help.openai.com/en/articles/12642688).
- Antigravity 1.5.30 has a [credit setting](https://antigravity.google/docs/settings/?app=cli), but [usage](https://antigravity.google/docs/cli/commands/usage/) does not prove an uncancelled Pro entitlement.

## Consequences

All three integrations provide only read access to the reset scheduler. Usage explains the block, and the server rejects previous clients requesting automatic prompts. Startup converts saved auto-start selections to read-only checks, retaining the five-hour and weekly deadlines and prior claims. Claude refresh reads saved telemetry and never sends a Haiku probe. No dedicated Codex kickoff login is required.

Ordinary chats and separate automation jobs are unchanged. Reopen dispatch only with evidence of both guarantees, tests covering cancellation and billing changes at dispatch, and a new explicit opt-in.
