# Onboarding: ask once about permissions

- Date: 2026-12-12
- Author: Claude Code, from Luka's answer in the second brain Slice 2 thread
- Status: idea, for when the hub is installed by people other than Luka (ADR 0050)

## What Luka said

While the hub is built for him, every thread runs with full permissions (`HUB_ALWAYS_EDIT`, on by default; agents in bypass / "yolo"). Nobody wants to be pinged for permissions all the time. For other people after publishing: do whatever is most seamless, and maybe ask at onboarding whether they want all permissions bypassed or the other way.

## Proposal

- One onboarding card, asked once: "Let agents work without asking (recommended)" or "Ask me before edits and commands". It sets the same switch `HUB_ALWAYS_EDIT` sets today, per install, changeable in settings.
- The hub's own guards stay on either way (account separation, no `main` pushes, `.env` and brain denies, repo hook / MCP preflight), so bypass means no prompts, not no limits.

## Update: Luka's calls on 2026-12-12 (while grading the Slice 5 replay)

- **His own install stays on full access, always.** Claude edit turns keep `bypassPermissions` plus targeted deny rules, and Codex Edit turns keep full access with no prompts. No sandbox work for his install now.
- **Other people choose at onboarding.** The published product offers the access level as a clear choice, per engine where the engine supports it:
  - Claude Code: "Work without asking" (`bypassPermissions` plus the hub's deny rules) or "Ask me first" (`dontAsk` with an allowlist).
  - Codex: "Full access" or "Workspace-write sandbox with network".
  - Antigravity and others: the nearest equivalent, or one honest line saying the engine has no such switch.
- **Do not build this yet.** It is planned here so the choice is ready when onboarding is built (ADR 0050). Until then the only setting is the existing `HUB_ALWAYS_EDIT` default.
- **Shape to keep:** one onboarding card with at most 3 options and the recommended one first, the same choice changeable later in Settings, and one stored value per install that each engine adapter maps to its own flags.
- **Open for the onboarding session:** whether the recommended default for new users is full access (most seamless) or the sandboxed option (safest first run), and how to close the deny-rule gaps listed in `STATE.md` for users who pick the careful mode.

## Consequence already taken

Thread mode is not a signal for anything that should understand intent: a brainstorm is recognised by a dictated first turn in any mode (second brain Slice 2, PR #183).
