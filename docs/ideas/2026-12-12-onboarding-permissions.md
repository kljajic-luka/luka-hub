# Onboarding: ask once about permissions

- Date: 2026-12-12
- Author: Claude Code, from Luka's answer in the second brain Slice 2 thread
- Status: idea, for when the hub is installed by people other than Luka (ADR 0050)

## What Luka said

While the hub is built for him, every thread runs with full permissions (`HUB_ALWAYS_EDIT`, on by default; agents in bypass / "yolo"). Nobody wants to be pinged for permissions all the time. For other people after publishing: do whatever is most seamless, and maybe ask at onboarding whether they want all permissions bypassed or the other way.

## Proposal

- One onboarding card, asked once: "Let agents work without asking (recommended)" or "Ask me before edits and commands". It sets the same switch `HUB_ALWAYS_EDIT` sets today, per install, changeable in settings.
- The hub's own guards stay on either way (account separation, no `main` pushes, `.env` and brain denies, repo hook / MCP preflight), so bypass means no prompts, not no limits.

## Consequence already taken

Thread mode is not a signal for anything that should understand intent: a brainstorm is recognised by a dictated first turn in any mode (second brain Slice 2, PR #183).
