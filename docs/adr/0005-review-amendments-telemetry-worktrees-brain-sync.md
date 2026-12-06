# 0005. Review Amendments: Honest Telemetry, Isolated Worktree Edit Mode & Brain GitHub Sync

Date: 2026-12-06
Status: Accepted — amends ADR-0003 and ADR-0004

## Context

Following review of `ADR-0003` and `ADR-0004` against real CLI capabilities (`claude`, `agy`), mobile coding safety, Grok GitHub workflows, and local git config hygiene, five concrete amendments were settled.

## Decisions

### 1. Build Order — Retain Full 5-Phase v1 Build
- Keep the original full 5-phase build order (completing Phases 1–5 before daily use) rather than splitting off a reduced thin slice first.

### 2. Honest Agent Status Bar (Amends ADR-0004 Section 3)
- Neither the `claude` CLI nor the `agy` CLI exposes remaining subscription quota percentages.
- Replace percentage "fuel gauges" with strictly honest, observable telemetry:
  - **Status pill per agent**: `Ready`, `Pending`, `Rate-limited`, or `Cooldown until HH:MM` (parsed from actual CLI errors/headers when present).
  - **Real local metrics**: session turn count and actual merged context bundle size (`usedChars / maxChars`).
  - **1-tap Cross-Agent Handoff**: immediate handoff action in the status bar / decision popover when an agent hits a limit.

### 3. Full-Permission Edit Mode Inside Isolated Git Worktrees (Amends ADR-0003 Section 5 & ADR-0004 Section 4)
- In `Edit` mode across personal repositories, agents operate with **full autonomous permissions** (zero nagging per-action approval prompts on iPhone/iPad).
- To keep `main` and active local working copies safe without adding friction, every `Edit`-mode thread runs inside its own **isolated `git worktree` and branch** (e.g., `.hub/worktrees/<thread-id>` on `hub/<thread-slug>`), where the agent can freely edit files and run commands inside that worktree.
- `Ask/Plan` (read-only) mode remains available as a toggle. Local merge/commit happens explicitly from the diff drawer, and pushing remains strictly user-confirmed (never auto-push).

### 4. Private `kljajic-luka/luka-brain` GitHub Sync for Direct Grok Access (Amends ADR-0003 Section 4)
- Sync `BRAIN_DIR` (`~/luka-brain`) with a private personal GitHub repository (`kljajic-luka/luka-brain`) so Grok (connected to Luka's personal GitHub) can read and write `STATE.md`, `ideas/`, `adr/`, and `personas/` directly rather than relying solely on copy-pasting.
- Provide an explicit user-triggered **"Sync Brain (Pull / Push)"** action in the hub that syncs clean Markdown only (never `hub.sqlite`, `.env`, or secrets).
- Remote creation and initial/subsequent pushes remain gated on Luka's explicit confirmation.

### 5. Personal Local Git Identity
- Replaced the placeholder git identity (`Grok Bot (for Luka)` / `noreply@localhost`) in `.git/config` with `Luka Kljajic` (`luka.kljajic@outlook.com`), strictly personal and isolated from any work/HireAI/NebCore/NebGuard setup.

## Consequences

- Phase 3 (`Agent Adapters & Telemetry`) will implement worktree-scoped `Edit` execution and honest status/cooldown parsing instead of synthetic quota percentages.
- Phase 4 (`PWA`) will render `Ready / Rate-limited / Cooldown until HH:MM` pills + turn/context counters, isolated worktree diffs/merges, and a manual `Sync Brain` action.
- Commits in `luka-ai-hub` now carry Luka's personal author identity.
