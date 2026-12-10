# ADR 0039 — iPhone-first hub: PR workflow permission, notifications, copy buttons, and mobile reader

- Date: 2026-12-10
- Status: Accepted
- Deciders: Luka (4 interactive answers), Antigravity

## Context

Luka uses the hub primarily from his iPhone (`apps/ios` and mobile Safari over Tailscale). Four gaps slowed down the mobile workflow:

1. Agents and the hub UI could not push `<type>/<slug>` branches, open PRs, or squash-merge them once checks passed, requiring a Mac terminal for every PR.
2. Push notifications (`ntfy`, ADR 0024) only fired for the Morning Brief and Auto-Runs, leaving live chat runs (`Needs you`, `Done`, `Error`, `Stalled`, `Quota/Capacity`) and PR CI updates silent.
3. PR `#64` added Copy buttons to output cards, previews, and diff `.md` files, but text inputs/textareas lacked Copy buttons, and Markdown outputs/diffs needed a full-screen iPhone-native reader sheet.
4. Mobile keyboard transitions and long-form sheet actions needed tighter viewport and thumb-zone ergonomics.

## Decisions

1. **Agents + hub can push, open PRs, wait for checks/CI, and squash-merge automatically on personal `kljajic-luka` repos.**
   - Direct pushes/force-pushes to `main`/`master` and any work/company GitHub accounts remain blocked at both the policy level (`~/luka-brain/AGENTS.md`, `AGENTS.md`) and technical guard level (`pre-push` hook + `CLAUDE_PR_DISALLOWED_TOOLS` + `gitPr.ts` login check).
   - The hub UI also exposes 1-tap **Open PR** and **Squash & Merge PR** actions in the Diff Drawer.

2. **Upgrade self-hosted `ntfy` now for instant iOS lock-screen pushes, action buttons, and deep links; architect behind `PushSender` for native APNs later.**
   - Works immediately on Luka's free Apple ID with zero spend, while keeping the interface ready for native APNs + Live Activities once the paid Apple Developer account is active.

3. **Notify on Needs you, Done, PR ready / CI passed or failed (1-tap action), and Run errored, stalled, or hit a quota/capacity wall (1-tap switch).**
   - Includes presence-aware suppression (skip `Done` / `Needs you` when Luka is actively viewing that thread) and configurable quiet hours (with optional urgent override).

4. **Add a Copy button to every non-empty text input/textarea, a full-screen iPhone Markdown reader sheet (for session outputs and `.md` files in diffs) with sticky Copy & Rendered/Raw toggle, and keyboard-safe / thumb-friendly mobile polish.**

## Consequences

- `applyAgentGuards` supports `allowPrWorkflow: true` (used by chat turns) while keeping strict block mode (`allowPrWorkflow: false`) for `autoRun` and existing guard tests.
- Deploy secrets (Cloudflare, `ntfy`, `hub-drop`, Grok webhook secret, `HUB_GITHUB_READ_TOKEN`, company/enterprise tokens) remain stripped from all agent child processes.
- Research ledger row `S30` in `docs/research/2026-12-06-hub-architecture-strategy/ledger.md` moves from `partial` to `built`.
