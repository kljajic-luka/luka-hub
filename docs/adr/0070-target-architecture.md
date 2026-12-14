# 0070. Target architecture

- Date: 2026-12-14
- Status: Proposed (from [`docs/research/2026-12-14-target-architecture.md`](../research/2026-12-14-target-architecture.md), checked against the codebase and official docs in [`docs/ideas/2026-12-14-target-architecture-audit.md`](../ideas/2026-12-14-target-architecture-audit.md)).
- Builds on [0003](0003-hub-v1-design-decisions.md) (Hono + `node:sqlite`), [0050](0050-product-north-star.md) (product direction), [0062](0062-engineering-at-scale.md) (incremental feature modules, cycle/import blocks, file growth warnings), [0068](0068-generated-state.md) (generated state), and [0069](0069-docs-only-ci-and-effort.md) (docs-only CI and observation-mode affected checks).
- Execution plan: [`docs/ideas/2026-12-14-target-architecture-plan.md`](../ideas/2026-12-14-target-architecture-plan.md).

## Context

The hub's runtime foundations are already strong: single-user local-first daemon, Hono, single-file SQLite WAL (`node:sqlite`), isolated git worktrees, and a headless-Chrome craft gate. Its main maintenance bottleneck is structural concentration in six large files:

- `apps/server/src/server.ts` (10,741 lines, 173 inline routes alongside 49 routes already extracted into 5 files)
- `apps/web/src/App.tsx` (8,326 lines, 293 hook calls)
- `apps/web/src/styles.css` (4,120 lines; lines 1–523 are already Tailwind v4 `@theme static` + `@layer base`, the remaining ~3,600 lines are mixed feature rules)
- `apps/server/src/db.ts` (3,522 lines)
- `apps/web/src/api.ts` (2,698 lines) and `apps/web/src/types.ts` (1,961 lines)

Every AI session that touches one feature pays the context cost of these monoliths and collides with parallel work in the same files. At the same time, preparing the hub for strangers (ADR 0050) requires closing real security and privacy boundaries before public release—without halting or colliding with active Calm UI work (ADR 0066, ADR 0067).

## Decision

Adopt a **local-first Modular Monolith organized by vertical feature slices**, with **Hexagonal ports strictly in `packages/core`** for volatile external boundaries (agent runtimes, OS sandboxes, git/worktrees, secrets), enforced by mechanical CI guard rails and monotonic line-count ratchets. Keep the existing single-file SQLite WAL database and single user-space daemon; adopt the asymmetric Apple strategy (hybrid Mac shell + native-first SwiftUI iPhone companion) in Group C.

### 1. Target folder map

The map reflects the domains that actually exist in the repository—preserving the 9 server subdirectories already built rather than artificially squeezing 14+ domains into 10 folders.

| Path | Responsibility | Allowed internal dependencies |
|---|---|---|
| `packages/contracts/` *(Group C)* | Shared Zod / OpenAPI 3.1 schemas, SSE event union types, generated TS/Swift clients | None (pure leaf package, zero Node/DOM APIs) |
| `packages/core/` | Hexagonal ports & adapters: agent runtimes (Claude, Codex App Server, Antigravity, future ACP), OS sandbox port (`SandboxPort`), router, context/brain engine, shared domain types | `packages/contracts` only (when added) |
| `apps/server/src/infra/` | Shared server plumbing: `db/` (`node:sqlite` driver, migrations, `VACUUM INTO` backups), `auth.ts` (origin/CSRF + token/Tailscale auth), `http.ts` (`HttpError`, body parsing, `/api/health`), `sse.ts`, `config.ts`, `listeners.ts` | `packages/contracts`, `packages/core` |
| `apps/server/src/modules/<domain>/` | Vertical domain modules, each owning its `routes.ts`, service/store logic, and one `index.ts` entry point: `threads`, `runs`, `repos`, `worktrees`, `changes`, `brain`, `research`, `attachments`, `autoRun`, `accounts`, `notifications`, `voice`, `tidy`, `handoff`, `watch`, `company`, `commands`, `updates` *(plus `integration/` observer; `grok` and `craftLab` audited for retention or removal)* | `packages/contracts`, `packages/core`, `apps/server/src/infra/` — **never** another module's internal files (cross-module calls go through `modules/<other>/index.ts` or wiring in `app.ts`) |
| `apps/server/src/app.ts` | Thin (<200 LOC) composition root wiring middleware and mounting each module router via `.route()` / `register*Routes` | `apps/server/src/infra/`, `apps/server/src/modules/*/index.ts` |
| `apps/web/src/shared/` | Shared UI primitives (Radix + Tailwind v4 `@theme` tokens), domain-split API client (`shared/api/`), SSE client, motion/accessibility helpers, layout shell | `packages/contracts` (when added) only; never `apps/server`, `packages/core`, or `node:*` |
| `apps/web/src/features/<feature>/` | Vertical UI slices with co-located components, hooks, utils and feature CSS: `workspace-hub`, `thread-timeline`, `composer`, `changes-inspector`, `attachments`, `brain`, `auto-runs`, `settings`, `mascot` | `packages/contracts`, `apps/web/src/shared/` — **never** peer `features/*` folders |
| `apps/web/src/App.tsx` | Thin (<250 LOC) top-level layout shell composing feature slices | `apps/web/src/shared/`, `apps/web/src/features/*/index.ts` |
| `packages/apple-kit/` *(Group C)* | Shared Swift package: generated OpenAPI client, SSE `Last-Event-ID` client, local SQLite read cache & offline outbox, Data Protection Keychain wrapper, audio capture helpers | Generated from `packages/contracts/openapi.json` |
| `apps/mac/` | Developer ID hybrid macOS app (AppKit chrome, sidebar, menus, `WKWebView` over local web app; `SMAppService` LaunchAgent + Sparkle 2 in Group C) | `packages/apple-kit` (Group C) + bundled server & web |
| `apps/ios/` | Native-first SwiftUI iPhone/iPad companion (Group C) + WidgetKit & Live Activity | `packages/apple-kit` (Group C) |

### 2. Mechanical boundary and hygiene rules

Enforce structure in CI and local checks (`node ops/qa/checks.mjs`) with remediation hints in every rule failure so agents fix violations in one turn:

1. **Package boundaries (ESLint + `dependency-cruiser`)**:
   - Fix the existing bug in `eslint.config.mjs` where `no-restricted-imports` blocks `@luka/*` instead of `@luka-ai-hub/*`.
   - `packages/core` never imports `apps/server` or `apps/web`.
   - `apps/web` never imports `apps/server`, `packages/core`, or `node:*`.
2. **Folder and vertical-slice boundaries (`dependency-cruiser` in CI + `eslint-plugin-boundaries` in ESLint)**:
   - `apps/server/src/modules/A` never imports internals of `modules/B` (cross-module access only via `index.ts` or composition in `app.ts`).
   - `apps/web/src/features/A` never imports peer `features/B`.
   - Runtime `node:sqlite` imports are restricted to `apps/server/src/infra/db/` (with explicit legacy allowlist entries for `db.ts`, `watch/store.ts`, `integration/store.ts`, `tidy/tidyIndex.ts`, `packages/core/src/brain/brainFts.ts` until consolidated in Group C).
   - Zero circular dependencies (`circular: true`) on new/migrated modules (existing cycles frozen in ratchet baseline until cleared).
   - Zero orphan production files (`orphan: true`) and `shared/` files require ≥ 2 dependents (`numberOfDependentsLessThan: 2`) once `shared/` is populated.
3. **Barrel and type-only import hygiene**:
   - `index.ts` is allowed **only** at package roots (`packages/*/src/index.ts`) and top-level slice roots (`modules/<domain>/index.ts`, `features/<feature>/index.ts`). Sibling files inside a slice import each other directly; no nested convenience barrels.
   - Enforce `@typescript-eslint/consistent-type-imports` (`import type` for type-only references).
4. **File budgets and monotonic ratchets (`ops/qa/ratchets.mjs` + `ratchets.toml`)**:
   - Legacy monoliths are tracked in `ratchets.toml` with line-count ceilings that tighten automatically as slices move out:
     - Enforced from Slice A1: `apps/server/src/server.ts` (10,741), `apps/server/src/db.ts` (3,522), `apps/web/src/api.ts` (2,698), `apps/web/src/types.ts` (1,961).
     - Report-only during open Calm UI slices (08–20), flipped to enforced in Slices A9/A11: `apps/web/src/styles.css` (4,120) and `apps/web/src/App.tsx` (8,326), so active Calm UI PRs are never blocked by unrelated refactors.
   - New and migrated files: ESLint `max-lines` 400 (`apps/server`, `packages/core`) and 350 (`apps/web`).
5. **Dead code, duplication and swallowed errors**:
   - `knip` v6 (`--treat-config-hints-as-errors`) for unused files, exports and dependencies (baseline/ratchet during migration, zero issues at end of Group A).
   - `jscpd` (`--min-lines 5 --min-tokens 50 --ignore-identifiers --ignore-literals --threshold <ratchet>`) catching both exact (Type-1) and renamed (Type-2) clones; ratchet threshold down toward ≤ 3%.
   - ESLint `no-empty` on catch blocks (allow only explicit documented comments when intentionally ignored).

### 3. What we drop from the report, and why

| Report proposal | Decision | Why |
|---|---|---|
| **Turborepo v2 (`turbo boundaries`, `turbo query affected`, `turbo.json`)** | **Drop** | `turbo boundaries` is officially experimental. The repository has only 3 JS/TS packages and already has `ops/qa/ciScope.mjs`, `ops/qa/affected.mjs` and `ops/qa/ciEvidence.mjs` (ADR 0069). `dependency-cruiser` + `eslint-plugin-boundaries` + fixed `eslint.config.mjs` cover both package and folder boundaries without adding another build orchestrator. |
| **Trim `AGENTS.md` to ~100 lines, fix `CLAUDE.md` to import `@AGENTS.md`, replace hand-kept `docs/MAP.md`** | **Drop** | Already solved: `AGENTS.md` is 54 lines, `CLAUDE.md` is 4 lines starting with `@AGENTS.md`, and `docs/MAP.md` (80 lines) is already CI-verified by `apps/server/test/affectedChecks.test.ts#L183`. |
| **10-module server map folding `research` into `brain`** | **Drop** | Built without reading the repo; leaves `changes`, `voice`, `tidy`, `handoff`, `watch`, `company`, `integration`, and `commands` homeless and would bloat `brain`. Use the real domain map in Section 1 above. |
| **Migrate `styles.css` to Tailwind v4 `@theme` and `@layer base`** | **Drop (already built)** | `apps/web/src/styles.css#L1-L523` already uses Tailwind v4 `@theme static` and `@layer base`. Only extract the ~3,600 lines of feature CSS below line 524. |
| **Bundle `@hono/zod-openapi`, TanStack Query and Zustand into the initial monolith splits (report PRs 2 & 8–11)** | **Defer to Group C** | Group A slices must keep behavior identical with zero risk of validation or caching regressions. Extract Hono routes and React features first; add `packages/contracts` (`@hono/zod-openapi` + `openapi-typescript` + `swift-openapi-generator`) in Group C once routes are modular, and adopt TanStack Query / Zustand only if client state complexity still warrants them after `App.tsx` is split. |
| **Enable `git config worktree.useRelativePaths true`** | **Drop** | Enables `extensions.relativeWorktrees` (incompatible with older Git / `libgit2`) and had a reported Claude Code `claude -r` resume bug with relative porcelain paths. |
| **Fix tagged-node headerless Tailscale bypass (Gravedecay #149) and add Host/CSRF origin middleware** | **Drop (already built)** | `apps/server/src/auth.ts#L67-L94,L163-L225` already blocks headerless proxied requests, foreign `Host` headers, and cross-site requests. Group B focuses on the real remaining auth gaps: open loopback without `HUB_TOKEN`, reverse-proxy/local `Tailscale-User-Login` forging (ClawPatrol #316), tightening `Sec-Fetch-Site: same-site` on mutations, and a `0600` Unix Domain Socket. |
| **Rebuild already-built runtime & SQLite primitives** | **Drop (already built)** | `codex app-server` adapter (`packages/core/src/adapters/codexAppServer.ts`), `detached: true` + `process.kill(-pid)` (`spawnUtils.ts`), SQLite WAL/`NORMAL`/`foreign_keys`/`busy_timeout`/`BEGIN IMMEDIATE` (`db.ts`), and 15 s SSE heartbeats with monotonic `seq` (`runs.ts`, `server.ts`) already exist. Keep and extend only the missing pieces (`run_events` SQLite persistence, `Last-Event-ID`, `PRAGMA user_version`, automated `VACUUM INTO` backups). |
| **Node 24 `--build-sea` for Mac single-executable packaging** | **Drop** | Verified false: `--build-sea` shipped in Node v25.5.0 and is missing from Node 24 LTS. Group C bundles a signed Node 24 binary (or evaluates `--experimental-sea-config` + `postject` / Node 26 LTS later). |
| **Hard-lock local execution to `@anthropic-ai/sandbox-runtime` config or force sandbox on Luka's own install** | **Modify** | Official Anthropic docs mark `@anthropic-ai/sandbox-runtime` a *beta research preview* whose config format may change, and `docs/ideas/2026-12-12-onboarding-permissions.md` keeps Luka's own install on full access while strangers choose at onboarding. Wrap `srt` behind a `SandboxPort` in `packages/core` and default public onboarding to safe mode in Group B. |
| **Unconfirmed benchmarks, version tags, and secondary claims** | **Drop** | Do not rely on unconfirmed claims listed in Section 2.3 of the audit (Larridin turnover, Joe Brown benchmark, exact SDK patch versions, MetricKit 27.2 deprecation, Conductor timeline). |

## Alternatives

- **Adopt Turborepo v2 or Nx now.** Rejected: adds a second orchestration layer on top of npm workspaces and `ops/qa/` (ADR 0069) for only 3 packages, and `turbo boundaries` is still experimental. Revisit only if the repo grows past ~8 JS/TS packages.
- **Big-bang rewrite into OpenAPI + TanStack Query while splitting.** Rejected: couples structural refactoring with runtime behavior changes, increasing regression risk and colliding with Calm UI.
- **Keep monoliths and rely on `docs/MAP.md` + prose conventions.** Rejected: `server.ts` (10,741 LOC) and `App.tsx` (8,326 LOC) keep growing and drive merge conflicts across parallel sessions.

## Consequences

- Every Group A slice is a small, behavior-preserving PR with a mechanical done-when test and a tightened ratchet in `ratchets.toml`.
- Open Calm UI work (slices 08–21) proceeds without merge conflicts while guard rails and `server.ts` splits land first (Slices A1–A8), followed by non-Calm web/CSS splits (A9–A11) and final `App.tsx` slim-down after Calm UI stabilizes (A12).
- Group B closes every verified public-release blocker (sandbox/permissions default, auth hardening, personal-string scrub, Apache-2.0 licence, `doctor`, automated SQLite backups) before inviting external users.
- Group C sequences Node 24 LTS, typed OpenAPI contracts, the notarized Mac release pipeline (`SMAppService` + Sparkle 2), and the native-first SwiftUI iPhone companion without blocking Groups A or B.
- **Going back:** every guard-rail tool in Slice A1 is dev-only configuration (`dependency-cruiser`, `eslint-plugin-boundaries`, `knip`, `jscpd`, `ratchets.toml`) and can be reverted or loosened independently without touching product code; each vertical module split is a standard refactor on `main`.
