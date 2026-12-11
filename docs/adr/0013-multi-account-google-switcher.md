# 0013. Multi-account Google switcher (3 Google AI Pro accounts)

- Date: 2026-12-06
- Status: Accepted, implemented 2026-12-06 (Claude Code)
- Deciders: Luka, Claude Code
- Amended by: [ADR 0053](0053-claude-lane-and-a2-retired.md) (2026-12-12: two accounts, A1 and A3; A2 is retired)
- Supersedes: the single-account rule in `AGENTS.md` Rule 4, ADR 0003 ("Single primary Google account only"), and ADR 0012 decision 1 and Path C (paid `GEMINI_API_KEY` overflow)
- Keeps: ADR 0012 Path A (agy quota-pool hop) and Path B (Antigravity <-> Claude Code handoff), the switcher strip, and "no silent auto-switching"

## Context

Luka pays for three Google AI Pro accounts and built the hub largely to work across all three from one place, keeping the same thread, worktree and brain. ADR 0012 ruled multi-account switching out on Google ToS grounds; Luka has decided to override that policy for his own accounts and accepts the risk.

Checked on this host (`agy` 1.5.25): `agy` has no account or profile flag, but it keeps its login per home folder. Run with a different `HOME`, `agy usage --json` answers "Please sign in to view account usage". So several logins can stay signed in side by side, one folder each.

## Decisions (brainstorm answers, 2026-12-06)

1. **Trigger: suggest, one click.** When the active account runs low (ADR 0012 threshold: <=15% of the 5h window left, or a `rate_limited` / `quota_exceeded` turn), the strip above the composer suggests the best other account or pool. Luka clicks once; the thread keeps going. The hub never switches accounts on its own.
2. **Continuity: try resume, else handoff.** On an account switch the hub first runs the next turn with the same `agy --conversation <id>` on the new account. If agy refuses it, the hub compacts the session into a handoff brief (as for the Claude Code handoff) and continues in a fresh conversation on the new account. Same hub thread and git worktree either way.
3. **Logins: one folder per account, all three in the hub.** Each account gets its own home folder under `.hub/agy-accounts/<n>/`. All three are signed in at once, so the hub can read all three quotas live. Luka's git and ssh setup is linked into each folder so edit turns still commit with his personal identity. The existing `~/.gemini` login (shared with the Antigravity desktop app) is left alone and is not one of the three; its conversation history stays with the desktop app.
4. **Usage view: all three side by side.** The usage popover lists every account with its Gemini and Claude & GPT bars, marks the active one, and has a "Use this account" button per row. The header pill shows the active account's 5h bar plus a small account badge (A1, A2, A3).
5. **Ranking: most room left, any option.** The strip ranks every option (same account's other pool, other accounts' pools, Claude Code) by remaining 5h quota, with a small tie-break bonus for options that keep the same conversation.
6. **Paid key: removed.** The `GEMINI_API_KEY` overflow switch from ADR 0012 Path C is removed, code included. Three subscriptions replace it.
7. **Setup: Add account button.** "Add Google account" in the usage popover opens a Terminal window running agy's sign-in for that account's folder. The hub picks the login up when it's done and labels the row with the account email.

## Consequences

- Google may restrict or suspend accounts used to rotate around usage limits. Luka knows and accepts this risk. Keeping every switch a visible, one-click choice (no automatic rotation) is the one mitigation kept.
- Claude Code's account rule does not change: Luka's personal Claude login only, never HireAI company credentials.
- `AntigravityAdapter` needs a per-turn account (home folder) instead of the per-turn paid key from ADR 0012. `buildAntigravityChildEnv` keeps scrubbing ambient Google keys.
- `AccountsService` runs `agy usage --json` once per signed-in account; the snapshot grows from one Antigravity entry to one per account.
- The desktop app's `~/.gemini` login and history are not visible to the hub.
- `AGENTS.md` Rule 4, the README agent table and ADR 0003 need updating to match.

## Implementation notes (2026-12-06, Claude Code)

- **Logins stay apart.** agy 1.5.25 stores its token through `/usr/bin/security` (go-keyring) with a file fallback. With `HOME` set to an account folder, `security list-keychains` shows only the System keychain, so agy writes its login inside that folder. Checked live: the real agy in an empty account folder answers "Please sign in to view account usage" while the host stays signed in. `Library/Keychains` is therefore never linked into an account folder.
- **Folders.** `.hub/agy-accounts/<1|2|3>/`, mode 0700 (`apps/server/src/agyAccounts.ts`). Linked in from the real home when present: `.gitconfig`, `.gitignore_global`, `.ssh`, `.gnupg`, `.config/git`, `.config/gh`, `.npmrc`, `Library/Developer`. Shell rc files are left out because they would expand `$HOME` to the account folder.
- **Active account.** Saved in `.hub/agy-accounts.json` as `{ active, emails }`. With no account chosen the hub keeps using the host `~/.gemini` login, so nothing changes until Luka picks one. A slot can only be made active once it is signed in.
- **Email.** agy has no command that prints the account. The hub reads the log line "OAuth: authenticated successfully as <email>" from `.gemini/antigravity-cli/cli.log` (then the newest `log/*.log`) and saves it, because agy rewrites `cli.log` on every run.
- **Add Google account.** `POST /api/accounts/antigravity/add-account` creates the folder, writes `sign-in-<n>.command` (exports `HOME`, then runs agy) and opens it in Terminal. The popover refreshes every 5s while that sign-in is pending and shows the command to run by hand if Terminal did not open. There is no remove-account action yet: delete the folder by hand.
- **Switching.** `PUT /api/accounts/antigravity/active-account` (`{ slot }`) from the popover, or `POST /api/threads/:id/switch-capacity` with `account` from the strip (switch type `account_switch`). The strip ranks other signed-in accounts' pools by 5h room left with a small bonus for keeping the conversation.
- **Resume, else handoff.** Before each agy turn the hub copies the conversation's local files (`conversations/<id>.db` with its WAL, `brain/<id>/`, `annotations/<id>.pbtxt`) from whichever folder ran it last into the active one. Every resumed agy turn also prepares a handoff brief (the thread's compacted summary, else a deterministic summary of the last 24 messages), unused unless needed. If agy refuses the conversation (it answers `conversation "<id>" not found`, instantly and with no tokens used), `AntigravityAdapter` reruns the same turn once in a fresh conversation with that brief and shows a "Fresh conversation" step in the activity panel.
- **Usage.** `agy usage --json`, `agy models` and the default model are read per folder. If the active account's model list comes back empty, the host catalog is used so the pickers and pool mapping keep working.
- **Paid key removed.** `GEMINI_API_KEY` support, the overflow route and its UI are gone; `buildAntigravityChildEnv` still scrubs ambient Google keys and now also sets `HOME` per turn.
- **Not yet verified.** Whether a conversation started on one Google account resumes on another; the first real switch will tell. The fallback brief covers a refusal either way.
