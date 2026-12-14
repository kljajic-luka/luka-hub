Target Architecture and Incremental Evolution Plan for luka-hub
1. One-Page Architecture Summary
To take luka-hub from a personal multi-agent workspace to a public, stranger-trusted open-source product that AI coding agents can safely extend for years, keep its strongest foundations—local-first ownership, single-file SQLite, git worktree isolation, and a calm UI—while evolving its internal structure into a single-user, local-first Modular Monolith organized by Vertical Feature Slices, fronted by one typed OpenAPI 3.1 + Server-Sent Events (SSE) contract and guarded by OS-level process sandboxing and automated CI boundaries. Under this target architecture, apps/server (upgraded from Node 22 to Node 24 LTS) stops concentrating 172 routes inside a 10,700-line server.ts flanked by ~170 flat files and splits into 10 isolated vertical domain modules (threads, runs, worktrees, brain, auto-runs, repos, accounts, attachments, notifications, updates), each owning its own HTTP routes, Zod schemas, SQLite queries, and tests. In parallel, apps/web breaks out of its 8,300-line App.tsx (~160 hooks) and 4,100-line styles.css into matching vertical feature folders backed by TanStack Query (server cache), a minimal Zustand store (ephemeral UI state), and Tailwind v4 @theme design tokens. [1][2][3]
Volatile external boundaries—agent harnesses (Claude Code, Codex, Antigravity, and future Agent Client Protocol runtimes), OS sandboxes, git worktrees, and secret storage—sit behind explicit Hexagonal ports in packages/core. Agent execution is decoupled from client connections via an append-only SQLite run_events log with monotonic sequence numbers (seq), giving every client gapless reconnect replay without adding a heavy PostgreSQL sync engine. Finally, the Apple strategy splits deliberately by platform constraints: apps/mac remains a notarized Developer ID hybrid app (native AppKit/SwiftUI chrome + SMAppService LaunchAgent + Sparkle 2 + local web canvas), whereas apps/ios graduates to a native-first SwiftUI companion powered by generated Swift OpenAPI clients, a local SQLite read cache, and an offline outbox so it passes App Store Review and opens instantaneously on cellular or offline networks. [1][2][3]
Rank
Highest-Payoff Architectural Change
Specific luka-hub Surface Changed
Primary Payoff
1
Split monoliths into vertical feature slices with CI ratchets
apps/server/server.ts (10,700 LOC), ~170 flat server files, apps/web/App.tsx (8,300 LOC), styles.css (4,100 LOC)
Cuts agent context read tokens dramatically per PR, ends parallel agent merge collisions, and lets an agent change one feature inside a bounded folder.
2
Close public-release security blockers before inviting strangers
packages/core permission defaults (HUB_ALWAYS_EDIT=true / bypassPermissions), apps/server Tailscale & loopback auth middleware
Replaces unsandboxed full-trust execution with @anthropic-ai/sandbox-runtime (Seatbelt/bubblewrap) + fail-closed hooks, and closes Tailscale header-spoofing and tagged-node bypasses.
3
Unify server-to-client contracts and SSE cursor replay
New packages/contracts (@hono/zod-openapi), apps/web API calls, apps/mac & apps/ios Swift networking
Generates compile-time typed clients for both React and Swift from one Zod schema, eliminating API drift and dropped mobile stream events.
4
Enforce mechanical guard rails and shrink agent docs to a map
Root AGENTS.md, CLAUDE.md, docs/MAP.md, .github/workflows, ESLint/Turborepo config
Replaces manual discipline with dependency-cruiser, eslint-plugin-boundaries, turbo boundaries, knip, jscpd, affected-only CI, and a ~100-line AGENTS.md map.
5
Execute an asymmetric Apple production strategy
apps/mac (Developer ID, SMAppService, Sparkle 2, Homebrew Cask), apps/ios (Native-first SwiftUI, GRDB/SQLiteData cache, Demo Mode)
Ships trusted Mac updates outside the restrictive Mac App Store sandbox while delivering an App Store-compliant, offline-capable iPhone app without tripling UI work.

A central discipline of this report is separating proven engineering practice from vendor hype or opinion. Across 2025–2026 production systems, converging evidence supports git worktree isolation, OS process sandboxing, append-only run logs, strict module boundaries, and automated dead-code/duplication enforcement. Conversely, Anthropic's December 2026 harness audit playbook ("Unhobbling agent harnesses", vendor-authored illustrative benchmark) found that heavy prompt scaffolding—mandatory specialist routing, per-tool-call reviewers, and aggressive token-countdown warnings—increased token costs by 11%–89% for zero accuracy gain or degraded completion. luka-hub should spend its complexity budget on deterministic infrastructure boundaries rather than elaborate prompt choreography. [1][2][3][4][5][6]
2. Target Architecture Structure
The target structure aligns runtime security boundaries with repository module boundaries so both human contributors and AI coding agents work against one predictable map. Every request from a phone, Mac app, or local browser crosses a single authenticated daemon boundary, routes into one vertical feature module, persists into a single SQLite WAL database (or portable Markdown brain), and dispatches agent runs into sandboxed process groups bound to dedicated git worktrees.
Monorepo Layout and Enforced Module Boundaries
To let an AI coding agent edit a feature safely without scanning the entire repository, the workspace is partitioned by deployment surface at the package level and by vertical feature slice inside apps/server and apps/web. Every internal workspace package exposes an explicit exports map in package.json, while sibling files inside a module import each other directly to avoid internal barrel-file overhead. [1][2][3][4][5][6]
Target Path
Boundary Tag
Responsibility
Allowed Internal Dependencies
packages/contracts/
type:contracts
Zod schemas, OpenAPI 3.1 document generator, SSE event union types, generated TS client
None (pure leaf package, zero Node/DOM APIs)
packages/core/
type:core
Hexagonal ports & adapters: agent runtimes (Claude Agent SDK, Codex App Server, ACP, Antigravity CLI), OS sandbox (srt/VM), git/worktree engine, secret registry, stuck detector
type:contracts only
apps/server/src/infra/
type:server-infra
Single node:sqlite driver + migrations + online backups, auth/CSRF middleware, /health & /openapi.json, SSE event bus, OTel GenAI logger, config loader
type:contracts, type:core
apps/server/src/modules/<feature>/
type:server-module
10 vertical slices (threads, runs, worktrees, brain, auto-runs, repos, accounts, attachments, notifications, updates); each contains routes.ts, service.ts, queries.ts, *.test.ts, and one index.ts entry point (research folds into brain)
type:contracts, type:core, type:server-infra (NEVER another server-module's internals)
apps/server/src/app.ts
type:server-root
Thin (<150 LOC) composition root wiring middleware and mounting each module's OpenAPIHono router via .route()
type:server-infra, type:server-module (index.ts only)
apps/web/src/shared/
type:web-shared
Design system primitives (Radix + Tailwind v4 @theme), typed API client, SSE hook, TanStack Query client, shared layout shell
type:contracts only
apps/web/src/features/<feature>/
type:web-feature
Vertical UI slices mirroring server domains (workspace-hub, thread-timeline, composer, diff-drawer, brain, auto-runs, settings, mascot)
type:contracts, type:web-shared (NEVER peer web-feature folders)
packages/apple-kit/
type:apple-shared
Swift Package (Swift 6.2+) shared by Mac & iOS: swift-openapi-generator client, SSE Last-Event-ID client, GRDB/SQLiteData cache & offline outbox, Data Protection Keychain wrapper, Whisper/audio capture helpers
OpenAPI spec from packages/contracts (codegen)
apps/mac/
type:apple-mac
Developer ID AppKit/SwiftUI shell (menus, sidebar, tabs, shortcuts, WKWebView, SMAppService LaunchAgent registration, Sparkle 2 updater)
type:apple-shared + bundled apps/web & apps/server
apps/ios/
type:apple-ios
Native-first SwiftUI iPhone/iPad app (Hub, Thread Stream, Approvals, Native Composer, Voice, Diff Review, Demo Mode) + WidgetKit & Live Activity extension
type:apple-shared
docs/ + AGENTS.md
type:docs
~100-line root AGENTS.md map, CLAUDE.md importing @AGENTS.md, nested per-package AGENTS.md, ARCHITECTURE.md, indexed ADRs, CI-generated docs/generated/db-schema.md & openapi.json
N/A

Process and Network Topology
At runtime, luka-hub remains a single authoritative user-space daemon on the user's Mac or Mac mini rather than splitting into networked microservices. On macOS, Luka Hub.app registers the bundled daemon via SMAppService.agent(plistName:) using a bundle-relative BundleProgram plist (macOS 13+). This lets macOS System Settings supervise launch-at-login and restart behavior natively while keeping the daemon in the logged-in user session so it can access user git repositories and the Data Protection Keychain. On headless Linux or developer terminals, the same Node 24 server runs under systemd or a user launchd service generated by luka-hub service install. [1][2][3][4][5]
The daemon exposes two local listeners: a 0600-permissioned Unix Domain Socket inside the user's Application Support directory for local Mac app and CLI IPC (eliminating local multi-user TCP exposure), and 127.0.0.1:<port> guarded by strict Host header allowlisting, Sec-Fetch-Site CSRF validation, and an explicit bearer token or verified identity check for local browser access and Tailscale Serve forwarding. When the iPhone connects remotely over Tailscale Serve HTTPS (or any user-configured HTTPS reverse proxy), reads travel over versioned OpenAPI REST endpoints, live agent updates stream via SSE with monotonic Last-Event-ID cursors, and optional lock-screen Live Activity or approval alerts transit a tiny, zero-log open-source APNs relay worker. [1][2][3][4][5]
3. Current vs. Target Architecture, Area by Area
Verification note: Direct inspection of kljajic-luka/luka-hub succeeded for the repository root listing and README, while internal files (docs/MAP.md, package.json, eslint.config.mjs, AGENTS.md, CLAUDE.md, and individual files inside apps/server) were not directly accessible. Current-state observations beyond the README—including exact line counts and internal flat file structure—rely on the project profile provided and are noted as (unverified from direct file inspection) where relevant.
3.1 Architecture for Agent-Written Code
Core Structural Pattern (Proven Practice vs. Expert Disagreement): Software architects debate four primary structuring approaches: Vertical Slice Architecture (VSA, Jimmy Bogard, 2018, pre-2025), Hexagonal / Ports & Adapters (Alistair Cockburn, 2005, pre-2025), Modular Monolith (Kamil Grzybek, 2021; Chris Richardson, May 2024, both pre-2025), and Event Sourcing / CQRS (Oskar Dudycz, 2021, pre-2025). Pure Hexagonal or Clean Architecture organizes code by horizontal technical layers (controllers/, services/, repositories/, mappers/), which forces coding agents to read and edit 5–8 distant folders and wrap simple SQLite CRUD in mock-heavy interfaces. Pure VSA keeps all code for one feature in one place, minimizing agent token traversal and parallel merge conflicts, but without mechanical enforcement it risks helper duplication and uneven conventions across slices. Full Event Sourcing across every entity (repos, accounts, preferences) adds projection-rebuild machinery that slows a solo developer down. [1][2][3][4][5]
For a one-person team steering AI agents, the highest-leverage synthesis is a Modular Monolith organized by Vertical Feature Slices inside apps/server/src/modules/* and apps/web/src/features/*, paired with Hexagonal Ports & Adapters strictly inside packages/core for volatile external integrations (agent runtimes, OS sandboxes, git/worktree commands, secret storage) and an append-only event log strictly for agent runs (not whole-app CQRS). Co-locating routes, business logic, and SQL per server module shrinks an agent's read footprint from 10,700+ lines in server.ts to a single ~300–1,200 LOC feature folder, while keeping agent-run history in an immutable Thread → Turn → Item event log mirrors OpenAI's Codex App Server (Feb 2026) and OpenHands V1 SDK (MLSys 2026 / Apr 2026). Dynamic runtime plugin architectures should be dropped/deferred for now: maintaining a stable, sandboxed third-party plugin ABI drains a solo maintainer, whereas declarative Markdown Skills (.agents/skills/) and MCP servers deliver user extensibility at near-zero core complexity, matching Imbue Sculptor (2026) and Warp Oz (2026). [1][2][3][4][5]
Public Module APIs vs. the Barrel-File Trap: Conventional wisdom often places an index.ts barrel in every directory, yet 2026 empirical evidence shows indiscriminate internal barrels hurt both build speed and AI reliability. An October 2026 study by Ultracite analyzed 3,333 files across 8 major JavaScript/TypeScript repositories (Zod, Hono, tRPC, Vite, Astro, Excalidraw, Next.js, VS Code core) and found that 91.2% (311 of 341) of internal barrel imports loaded more modules than needed (median 7 vs. 5; extreme cases loaded 420 modules instead of 95 in Excalidraw and 303 instead of 2 in Astro) and 21% of sampled import cycles existed solely because of barrel files. Removing internal barrels in a real TypeScript codebase yielded 29% faster production builds and dropped build-time standard deviation from 3.7s to 0.6s in an August 2026 practitioner benchmark. Crucially, Ultracite also tested Claude Code and Codex against single-file barrel lint rules and observed 7 of 8 agent runs bypassing the linter without fixing load cost—3 Claude runs re-declared exports as local const objects and 3 Codex runs duplicated implementation functions into the barrel. The proven boundary rule for luka-hub is therefore narrow: permit index.ts ONLY as the public entry point of each workspace package and each top-level feature module (paired with package.json#exports), require direct file imports between siblings inside a module, and enforce import type for type-only references (which eliminated 171 of 996 cycle warnings in Ultracite's Oxlint test). [1][2][3][4][5]
Dependency Enforcement Tooling (Package vs. Folder Level): Monorepo boundary tools operate at two different granularities. Nx @nx/enforce-module-boundaries and Turborepo v2 turbo boundaries validate dependencies strictly between workspace packages declaring package.json or project.json tags; they cannot stop apps/server/src/modules/brain/ from importing apps/server/src/modules/worktrees/. Conversely, dependency-cruiser and eslint-plugin-boundaries (or Sheriff) enforce folder-level rules inside an app, with dependency-cruiser adding circular-dependency graphs, orphan detection, and "shared-enough" checks ensuring files in shared/ are used by at least two modules. Because luka-hub already uses npm workspaces without Nx, pairing lightweight Turborepo v2 (for package-level boundaries and affected task caching) with dependency-cruiser + eslint-plugin-boundaries (for folder-level vertical slice isolation) gives complete protection without Nx's full workspace adoption overhead. [1][2][3][4][5]
Typed Contracts Between Server and Clients:
Contract Option
TypeScript DX (apps/web)
Swift Support (apps/mac, apps/ios)
Streaming / SSE
Verdict for luka-hub
@hono/zod-openapi + openapi-typescript + apple/swift-openapi-generator
High: one Zod schema validates runtime JSON and emits OpenAPI + TS types
First-party Apple generator (v1.14.4, Nov 2026; Swift 6.2–6.4, namespace file splitting)
Pair OpenAPI REST with typed SSE schema union in packages/contracts
Keep Hono, Adopt OpenAPI: incremental drop-in over existing Hono routes; serves React, Swift, and external curl/CLI users from one spec.
Hono RPC (hc())
Zero codegen via import type
None (TS-only)
Request/response only
Insufficient alone: leaves apps/mac and apps/ios untyped; chaining 172 routes on one app slows TypeScript inference unless split into precompiled .d.ts sub-routers.
tRPC v11
Fastest pure-TS inference (late 2025)
None without fragile adapters (not REST)
Built-in SSE/WS subscriptions
Drop/Avoid: forces rewriting 172 Hono routes and locks out Swift and non-TS consumers.
oRPC / ts-rest
Contract-first Zod + OpenAPI generation (2026)
Via emitted OpenAPI
REST-first; oRPC adds RPC DX
Viable alternative, though @hono/zod-openapi avoids introducing a second routing framework atop Hono.
ConnectRPC + Protobuf (Buf)
Strong generated TS + buf breaking CI checks
Official Swift codegen
Native streaming + HTTP/JSON curl-able
Strong runner-up for strict multi-language contracts, but adds Protobuf toolchain friction and larger migration from Hono/Zod.

One Hono-specific scaling rule matters immediately for luka-hub's 172 routes: @hono/zod-openapi official documentation warns that long chains of .openapi() calls on a single OpenAPIHono instance slow TypeScript type-checking substantially, recommending small feature-scoped OpenAPIHono instances mounted via .route(). Splitting server.ts by feature therefore accelerates both agent token usage and tsc.
Where Agent Docs Should Live: OpenAI's Codex team described building an internal ~1M-LOC product over five months (Aug 2025–Feb 2026; vendor-authored case study, multi-year maintainability not yet independently verified) with zero hand-written code. Their most transferable lesson directly fixes luka-hub's hand-kept docs/MAP.md and dual instruction files: monolithic agent manuals rot immediately and crowd out task context. Instead, keep root AGENTS.md to ~100 lines strictly as a map pointing into a structured docs/ system of record (ARCHITECTURE.md, auto-generated docs/generated/db-schema.md, active plans) and place nested AGENTS.md files inside subpackages (OpenAI's main repo maintains 88 nested AGENTS.md files). Watch one critical late-2026 Claude Code quirk verified in September–October 2026: since Claude Code v2.1.277, Claude Code ignores AGENTS.md whenever a CLAUDE.md exists in the same directory or above unless CLA[span_64](start_span)[span_64](end_span)UDE.md explicitly imports @AGENTS.md. Make AGENTS.md the single cross-tool map (supported by Codex, Cursor, Copilot, Warp, Gemini CLI, and ACP tools), reduce CLAUDE.md to @AGENTS.md plus a few Claude-specific lines, and replace hand-edited docs/MAP.md with CI-generated route and schema maps so documentation cannot drift. [1][2][3]
Component
Decision
Current luka-hub State
Target State
apps/server/server.ts & ~170 flat files
Change
10,700-LOC route file + flat siblings (unverified from file inspection)
<150-LOC app.[span_70](start_span)[span_70](end_span)ts composition root + 10 vertical modules (modules/<domain>/)
apps/web/App.tsx & styles.css
Change
8,300-LOC App.tsx (~160 hooks) + 4,100-LOC CSS (unverified from file inspection)
<250-LOC shell + feature folders (features/<domain>/) + TanStack Query + Zustand + Tailwind v4 @theme
API & Event Schemas
Change
Implicit/hand-synced JSON across Hono, React, Swift (unverified)
packages/contracts (@hono/zod-openapi → openapi.json → TS + Swift codegen)
AGENTS.md, CLAUDE.md, docs/MAP.md
Change
Hand-kept MAP.md + dual root instruction files
~100-line AGENTS.md map + nested package AGENTS.md + CLAUDE.md (@AGENTS.md) + CI-generated maps
69 ADRs & STATE.md
Keep & Prune
69 ADRs + generated STATE.md
Keep STATE.md generator; add docs/adr/index.md marking each ADR Active, Superseded, or Historical
Headless-Chrome "craft" QA harness
Keep
Custom QA harness with screenshots (unverified from file inspection)
Keep and expose to Evaluator agents via Playwright/CDP so agents visually verify UI PRs (matches 2026 Anthropic & OpenAI practice)

3.2 Agent Runtime, Orchestration, and Harness Design
Production multi-agent coding systems in 2025–2026—Claude Code & Claude Agent SDK, OpenAI Codex App Server, Zed + JetBrains ACP, OpenHands V1 SDK, Imbue Sculptor, Conductor, Cursor Cloud Agents, Warp Oz, and Cognition's Devin—have converged on clear runtime fundamentals while revealing where complexity backfires. (Note: Public primary architecture documentation for Devin's proprietary cloud runtime internals is unavailable; verified public facts cover its async cloud-VM execution model supporting 5–20 parallel tasks and Devin Desktop's 2026 adoption of ACP for third-party agents.) [1][2][3][4][5][6][7][8][9]
Harness Protocols & Adapters (packages/core/src/adapters/): Spawning raw CLIs and parsing ad-hoc stdout breaks whenever vendor flags shift. Two structured protocols matured in 2025–2026. First, vendor-native structured harnesses: OpenAI's Codex App Server (Feb 2026) communicates via bidirectional JSON-RPC Lite (JSONL over stdio) using Thread → Turn → Item (item/started, item/*/delta, item/completed) primitives, pauses turns on server-initiated approval requests, and generates client bindings via codex app-server generate-ts. Anthropic's Claude Agent SDK (renamed Sep 29, 2025; TS v0.3.346, Dec 2026, tracking Claude Code v2.1.346) wraps the Claude Code binary with typed messages, 35 hook events, and fail-closed hooks (onFailure: "block", shipped Nov 3, 2026 in TS 0.3.317) where a PreToolUse deny blocks execution even in bypassPermissions mode. Second, the open Agent Client Protocol (ACP)—launched by Zed (Aug 27, 2025), co-developed with JetBrains (Oct 6, 2025), Apache-2.0 licensed, stable v1—already connects 48+ agents (including Claude Code, Codex, Gemini CLI, and Devin Desktop) over JSON-RPC stdio, passing MCP servers and handling inline diffs and permission prompts. Crucially, ACP omits shared cross-agent memory and standardized conversation history, directly validating luka-hub's own brain + SQLite layer. packages/core should normalize all backends behind one AgentRuntimePort: implement a first-class Claude Agent SDK adapter (for fail-closed hooks and native context metrics), a Codex App Server adapter, a universal ACP v1 adapter (future-proofing 48+ agents), and keep the existing CLI wrapper for agy (Antigravity) until it speaks ACP. [1][2][3][4][5][6][7][8][9]
Sandboxing & Worktrees (Learning from OpenHands V1, Sculptor, Conductor, and 36 Claude Code CVEs): A major 2025–2026 industry course correction occurred independently at OpenHands V1 (Nov 2025 / MLSys 2026, arXiv:2511.03690v2) and Imbue Sculptor (launched Oct 2025 with mandatory Docker containers; open-sourced MIT in 2026): both dropped mandatory Docker containers for every local run in favor of local git worktrees by default with containers/VMs as an opt-in backend. Mandatory containers broke local MCP servers, caused split-brain crashes between agent and container processes, and slowed non-dockerized repos. Meanwhile, Conductor's November 4, 2026 acquisition by Meta and November 20, 2026 shutdown of Conductor Cloud (with local Mac app sunsetting in early 2027) underscore why developers increasingly value local-first, open-source worktree orchestration they control. [1][2][3][4][5][6][7][8][9]
However, git worktrees alone do not sandbox processes. An October 31, 2026 security review by QuintAI cataloging 36 published Claude Code advisories since 2025 on GitHub revealed three persistent attack classes: before the prompt (CVE-2026-21852, Jan 2026, leaking API keys via repo ANTHROPIC_BASE_URL; CVE-2026-33068, Mar 2026, skipping workspace trust via .claude/settings.json; CVE-2026-40068, Apr 2026, inheriting trust through a crafted git worktree commondir), around the prompt (exfiltration via pre-approved domains), and underneath the prompt (CVE-2026-25725, Feb 2026, escaping bubblewrap by planting a SessionStart hook in .claude/settings.json). Anthropic's own 2026 documentation notes that Claude Code's built-in Bash sandbox does not confine Read/Edit/WebFetch tools, hooks, or local MCP servers—and Anthropic reverted autoAllowBashIfSandboxed from true back to false in Claude Code v2.1.325 (Nov 13, 2026; meaning the widely cited Oct 2025 84% prompt-reduction figure applies only when auto-allow is explicitly re-enabled). [1][2][3][4][5][6][7][8][9]
Consequently, luka-hub's current README default (HUB_ALWAYS_EDIT=true running bypassPermissions / --dangerously-skip-permissions) is unacceptable for public distribution. Replace it in packages/core/src/sandbox/ with a Two-Tier Isolation Model:
Worktrees, Queues, Retries, Cancellation, Secrets, and Streaming Replay: Inside apps/server/src/modules/worktrees and modules/runs, enforce five production runtime invariants. First, configure git config worktree.useRelativePaths true (Git 2.48+, Jan 2026) so worktrees stay portable, adopt Conductor's .worktreeinclude copy rules and deterministic per-worktree port allocation (HUB_WORKTREE_PORT), and use APFS Copy-on-Write / pnpm shared stores where available to minimize dependency disk bloat. Second, separate a SQLite-backed bounded run queue (with configurable --max-concurrent-tasks, mirroring Warp Oz and Cursor's local worktree concurrency caps) from a serialized per-repo merge queue that previews conflicts via git merge-tree, rebases one completed branch onto main at a time, runs verification tests, and merges sequentially—the proven "parallel execution, sequential integration" rule that ends parallel PR clashes. Third, distinguish retryable transient errors (HTTP 429/5xx with exponential backoff) from non-retryable configuration failures (such as Claude Agent SDK TS 0.3.318's config_file_invalid, which must trigger an operator alert rather than retrying) and semantic loops, halted by an OpenHands-style StuckDetector reading the run event log (flagging 4+ identical action↔observation pairs) plus explicit --max-turns and --max-budget-usd hard caps. Fourth, spawn every agent CLI with detached: true in its own POSIX process group and cancel via process.kill(-child.pid, 'SIGTERM') followed by a 5-second SIGKILL escalation so grandchild test servers never leak as orphans. Fifth, isolate secrets completely from sandboxes: scrub inherited provider env vars (extending luka-hub's existing scrubbing), mask secrets before writing to run_events via an OpenHands-style SecretRegistry, restrict HTTP hook env interpolation via httpHookAllowedEnvVars, and execute git push/gh strictly on the host daemon after human diff review (mirroring Claude Code Web's scoped Git proxy). Finally, make SSE replay gapless by persisting monotonic seq numbers in run_events, emitting id: <seq> and : heartbeat\n\n every 10–15 seconds (avoiding proxy 30–60s idle drops and iOS Safari's ~30s background freeze), and executing subscribe-before-replay (high-water mark handoff) on reconnect. [1][2][3][4][5][6][7][8][9][10][11][12]
Observability & Cost Tracking: Standardize telemetry in apps/server/src/infra/telemetry.ts on OpenTelemetry GenAI Semantic Conventions (open-telemetry/semantic-conventions-genai, dedicated repository May 2026, v1.42.0 June 2026). Record every run as an invoke_agent span containing chat and execute_tool spans with gen_ai.provider.name, gen_ai.request.model, gen_ai.usage.input_tokens, gen_ai.usage.output_tokens, and gen_ai.client.operation.duration. Because both Claude Code and Codex natively export OTel metrics/logs, luka-hub can roll them straight into its local SQLite usage bars while offering optional local OTLP export for power users. [1][2][3][4][5][6][7][8][9][10][11][12]
Proven Practice vs. Hype in Multi-Agent Harnesses: A pervasive 2026 trap is stacking multi-agent "committees" and rigid verification rituals into prompts. In December 2026, Anthropic published "Unhobbling agent harnesses" (Lance Martin; vendor playbook with an illustrative toy support-desk benchmark), showing that outdated prompt scaffolding inflates token spend sharply with zero accuracy improvement.
For luka-hub's Auto-runs and prompt templates, the implication is concrete. Keep the decoupled Generator vs. Evaluator sprint pattern from Anthropic's long-running harness research (Nov 2025 & 2026, exact month of second post unverified): run an independent Evaluator at sprint completion using luka-hub's headless-Chrome / Playwright MCP QA checks against an explicit contract, and store Auto-run backlogs in JSON rather than Markdown so models do not casually overwrite task checklists. Drop per-tool-call LLM reviewers, mandatory specialist sub-agent routers, IMPORTANT/CRITICAL prompt inflation, aggressive token-countdown prompts, and bespoke manual context-reset loops that newer models (Opus 4.5+/5, GPT-5.6/6.1) supersede with native compaction. Periodically run /doctor prompt-audit and /claude-api harness-audit on luka-hub's own prompts to strip obsolete scaffolding. [1][2][3][4][5][6][7][8]
3.3 State, Data, SQLite, and Cross-Device Sync
SQLite Operational Hardening (node:sqlite on Node 24 LTS): Today luka-hub targets Node 22, where node:sqlite requires --experimental-sqlite. Upgrading engines.node to Node 24 LTS (supported through April 2028) unlocks flagless node:sqlite (Release Candidate in Node 24.15+; promoted to stable in Node 27 alpha 0.2.0) with zero C++ native-addon compilation across Apple Silicon and Linux. Consolidate all database access into a single [span_40](start_span)[span_40](end_span)[span_43](start_span)[span_43](end_span)apps/server/src/infra/db/ module owning DatabaseSync and a prepared-statement cache so feature modules never import node:sqlite directly. Open .hub/hub.sqlite with timeout: 5000, PRAGMA journal_mode = WAL, PRAGMA synchronous = NORMAL, and PRAGMA foreign_keys = ON; define all new tables with STRICT typing; and wrap multi-statement writes in BEGIN IMMEDIATE transactions to prevent SQLITE_BUSY upgrade deadlocks under concurrent HTTP, SSE, and Auto-run writes. Keep synchronous queries indexed and bounded (EXPLAIN QUERY PLAN), moving heavy exports or compactions to a Node worker thread so they cannot stall HTTP handlers. [1][2][3][4][5][6][7][8]
For schema evolution and backups, track numbered, transactional, forward-only SQL migrations with PRAGMA user_version, and adopt Duplicati's production safety habit of capturing an automated pre-migration snapshot before executing DDL. Crucially, never back up a live WAL-mode SQLite file with cp: September–November 2026 reproductions on Node 24.6 and 24.21 verified that copying only .db while a writer holds uncheckpointed WAL frames yields missing tables or corrupt snapshots. Schedule daily and pre-migration backups using SQLite's VACUUM INTO '<path>' (produces a consistent, compacted standalone file even from a read-only handle) or node:sqlite's built-in online backup() API, retaining 14 rolling snapshots and deleting stale -wal/-shm files before any restore. For users wanting continuous off-site S3/R2 backups without a Go Litestream sidecar, offer an optional adapter using @platformatic/sqlite-js-stream (2026), which streams Litestream-compatible LTX v0.5.2 files directly from Node. [1][2][3][4][5][6][7][8]
Sync Engine vs. Request-Response + Event Log (Lessons from Linear, Figma, Zed, and Modern Sync Engines): Evaluating marquee local-first architectures clarifies what luka-hub should steal and what it should avoid. Linear (2023 talk, pre-2025; Aug 18, 2026 delta-sync rebuild) treats client IndexedDB as a real local database, queues offline mutations in a persisted __transactions store, and streams monotonic SyncAction deltas keyed by lastSyncId (by August 2026, serving 20+ TB of multi-tenant sync actions even required adding turbopuffer inverted indexes for permission filtering). Figma (Evan Wallace, 2019, pre-2025; Jul 2026 review) deliberately skipped both Operational Transforms and peer-to-peer CRDTs, proving that a central authoritative server applying per-property Last-Writer-Wins registers handles conflict resolution far more simply whenever one server owns ground truth. Zed (DeltaDB, 2025–2026) stores operation-centric CRDTs in local SQLite specifically for simultaneous multi-cursor text editing. Meanwhile, leading off-the-shelf sync engines—Rocicorp Zero (Dec 2024–2026), ElectricSQL (v1.0 Mar 17, 2025), and PowerSync—all rely on server-side databases with logical replication or change streams (principally PostgreSQL, not single-file SQLite). Requiring every open-source luka-hub user to deploy Postgres plus a sync cache sidecar on their Mac would destroy zero-config local simplicity. [1][2][3][4][5][6][7][8]
Because luka-hub is a single-user hub with one authoritative .hub/hub.sqlite server, it does not need multi-user CRDTs or Postgres logical replication. Instead, combine the three highest-value patterns from Linear and Figma directly on SQLite:
Data Layer
Decision
Current luka-hub State
Target State
Primary DB Engine
Keep & Upgrade
Single-file .hub/hub.sqlite on Node 22 node:sqlite
Node 24 LTS flagless node:sqlite, WAL + BEGIN IMMEDIATE + STRICT + user_version migrations
Backup Strategy
Change
Manual/implicit (unverified)
Automated pre-migration + daily VACUUM INTO snapshots + optional @platformatic/sqlite-js-stream S3/R2 export
Two-Layer Context (~/luka-brain + docs/)
Keep & Generalize
Hardcoded ~/luka-brain + per-project docs/
Keep Markdown-first portable brain; configure via HUB_BRAIN_DIR (default ~/LukaHub/brain or user-selected folder)
Cross-Device Sync
Change
Request-response + per-run SSE replay
Authoritative SQLite delta cursor (lastSyncSeq) + SSE Last-Event-ID + client read cache (IDB / GRDB) + iOS offline outbox
Postgres Sync Engines (Zero/Electric/PowerSync)
Drop / Reject
Not used
Rejected to preserve zero-infra single-file SQLite installation

3.4 macOS and iOS Production Systems Engineering
(The strategic Native vs. Hybrid vs. WebView UI fork is resolved in Section 6; this section specifies the Apple systems architecture needed for public release.)
Sharing Logic (TypeScript Core vs. Swift Packages vs. Rust/Zig FFI): Mitchell Hashimoto's Ghostty proved that sharing a C-ABI Zig core (libghostty) beneath native SwiftUI/AppKit macOS UI achieves best-in-class terminal rendering speed, yet Hashimoto observed in September 2024 (pre-2025) that the Swift macOS GUI alone grew into a large, complex codebase. Rewriting packages/core in Rust or Zig to FFI-link into Swift would forfeit native access to @anthropic-ai/claude-agent-sdk, @anthropic-ai/sandbox-runtime, and node:sqlite while providing zero perceptible speed advantage on LLM-bound agent turns. The pragmatic split for luka-hub keeps all domain logic and agent orchestration in the local TypeScript daemon, generates strict Swift 6 models and networking clients from packages/contracts/openapi.json via apple/swift-openapi-generator (v1.14.4, Nov 5, 2026; Swift 6.2–6.4), and shares Apple-only client plumbing (SSE cursor parser, GRDB/SQLiteData cache & outbox, Keychain, audio/Whisper helpers) in one Swift Package (packages/apple-kit). [1][2][3]
Background Work (launchd vs. Login Items vs. SMAppService vs. XPC): Today luka-hub uses a hand-configured Mac mini launchd service alongside manual server start/stop inside Luka Hub.app. On macOS 13+, Apple deprecated legacy SMLoginItemSetEnabled and SMJobBless in favor of SMAppService. Use SMAppService.agent(plistName:) referencing a bundle-relative BundleProgram inside Luka Hub.app/Contents/Library/LaunchAgents/ rather than a root LaunchDaemon or raw user ~/Library/LaunchAgents/ shell installs. A LaunchAgent runs as the logged-in user (required for user repo access and Apple's Data Protection Keychain), integrates cleanly with System Settings → Login Items, and survives window closes (⌘W) automatically. Prefer a 0600 Unix Domain Socket over XPC between Luka Hub.app and the Node daemon so the exact same Node daemon serves apps/mac, local browsers, and Tailscale without maintaining an Objective-C/XPC bridge (XPC remains useful only if you later isolate a native Swift helper inside a sandboxed app). [1][2][3]
App Sandbox vs. Developer ID, Hardened Runtime, Notarization, and Sparkle 2: The Mac App Store mandates App Sandbox, which forbids spawning arbitrary user-installed developer binaries (claude, codex, git, gh, npm, docker) across arbitrary repository folders. Following Ghostty, Conductor, Sculptor, and indie developer tools like FlightKit (2026), distribute apps/mac directly via Developer ID outside the Mac App Store. Sign every nested helper, Sparkle XPC service (-spks and -spki if ever sandboxed, or stripped when unsandboxed), and the bundled Node 24 runtime inside-out (avoid codesign --deep during signing; use --deep --strict only for verification) with Hardened Runtime (--options runtime) and --timestamp; submit both .app and .dmg via xcrun notarytool (altool was retired Nov 1, 2023, pre-2025); and run xcrun stapler staple so Gatekeeper validates offline. (Packaging note: Node's --build-sea Single Executable Application works cleanly with built-in node:sqlite because there are no .node native addons, but Node's docs note macOS SEA CI testing covers arm64 only—bundle a signed arm64 SEA for Apple Silicon builds or a signed universal Node binary if Intel Macs are supported.) Replace luka-hub's git-pull self-update on macOS (which breaks code signatures) with Sparkle 2 (SPUStandardUpdaterController) using EdDSA (ed25519) keys (SUPublicEDKey), signed HTTPS appcasts (SURequireSignedFeed, SUVerifyUpdateBeforeE[span_61](start_span)[span_61](end_span)xtraction), and binary deltas, paired with a Homebrew Cask tap declaring auto_updates true and a livecheck pointing to the same appcast.xml. [1][2][3]
Keychain, iOS Push Relay, Crash Reporting, Accessibility, and App Store Review: Store hub bearer tokens, webhook secrets, and optional API keys in the Data Protection Keychain (SecItem API with kSecUseDataProtectionKeychain: true on macOS, default on iOS; Apple TN3137) rather than .env files or the legacy file-based login keychain, gaining Secure Enclave protection, biometric gating, and optional iCloud Keychain sync. For remote iOS push alerts and remote ActivityKit Live Activity updates (iOS 17.2+), remember that every remote notification must pass through APNs signed by the app publisher's .p8 key, which cannot be embedded in a public self-hosted server. Follow Home Assistant Companion's model: run a minimal, open-source, stateless, zero-log APNs relay (e.g., Cloudflare Worker) forwarding opaque or end-to-end-encrypted wakeup alerts, while letting privacy-strict users self-build with their own Apple Developer team or use ntfy/local polling. For crash diagnostics, adopt Apple MetricKit (MXMetricManager on macOS 12+/iOS 15+, migrating to iOS/macOS 27's async MetricManager DiagnosticReport APIs as MXDiagnosticPayload.crashDiagnostics is deprecated in 27.2) to capture system OOMs and hangs with zero SDK footprint, paired with an opt-in crash-upload prompt (or opt-in Sentry Cocoa with dSYM symbolication) because MetricKit omits pre-crash session breadcrumbs and requires user diagnostics opt-in. On accessibility, standard SwiftUI/AppKit views supply VoiceOver and Dynamic Type automatically, whereas any retained WKWebView requires explicit ARIA landmarks, non-trapped keyboard focus between native chrome and web DOM, and Accessibility Inspector validation. [1][2][3]
To pass iOS App Store Review cleanly on the first submission, engineer five review requirements upfront rather than patching after rejection: (1) satisfy Guideline 4.2 (Minimum Functionality) with native SwiftUI navigation, native offline empty/cached states (never a raw browser error page), native composer, voice capture, widgets, and Live Activities; (2) satisfy Guideline 4.2.3(i) by allowing any HTTPS/LAN hub URL rather than mandating Tailscale installation; (3) satisfy Guideline 2.1 (App Completeness) by shipping a clearly badged built-in Demo Mode (driven by an isDemo controller flag so reviewers without a Mac mini can exercise realistic streaming threads, approvals, and diffs); (4) verify Guidelines 2.5.2, 2.5.4, and 2.5.5 (no hidden downloadable executable code in WebViews, properly declared audio background mode for locked voice recording, full IPv6-only network compatibility, and accurate App Store privacy labels + live support/privacy URLs); and (5) once build machines and CI standardize on Xcode 27+, convert apps/mac and apps/ios from legacy project.pbxproj to Apple's JSON project.xcproj format (Xcode 27.2, Oct 2026; incompatible with Xcode 26 or earlier) with xcrun xcprojformatter in CI and Xcode MCP / xcodebuildmcp so AI agents can add Swift files without merge-conflict corruption. [1][2][3]
3.5 Making It Public: Security Model, Distribution, Privacy, and Licensing
Releasing luka-hub publicly changes its threat model from a trusted single owner on a private LAN to defending strangers' machines against prompt-injected repositories, local-network spoofing, and accidental credential exfiltration. Every ingress and execution boundary must fail closed before cutting v0.1.0.
Three Security Blockers to Close Before Public Launch: First, flip HUB_ALWAYS_EDIT=true off by default so strangers never start with unsandboxed bypassPermissions or --dangerously-skip-permissions; require Tier-1 srt sandboxing + fail-closed PreToolUse hooks for local runs and Tier-2 container/VM isolation before permitting unattended bypassPermissions. Second, close both 2026 Tailscale Serve authentication vulnerabilities present in luka-hub's current loopback-header design. In ClawPatrol #316 (May–Sep 2026), trusting Tailscale-User-Login whenever the immediate peer is 127.0.0.1 allowed trivial impersonation whenever a user placed nginx, Caddy, or cloudflared in front of the service without stripping that header. In Gravedecay #149 (2026; matching Tailscale's Jan 14, 2026 Serve documentation), Tailscale Serve deliberately omits Tailscale-User-Login for tagged nodes (tag:*), meaning any backend treating a missing header on loopback as "trusted local owner" grants tagged tailnet machines full unauthenticated access. Fix both in apps/server/src/infra/auth.ts by failing closed on every TCP request: auto-generate a cryptographically random bearer/session token on first boot (stored in Data Protection Keychain or 0600 config and paired to iOS via QR code), make Tailscale identity auth an explicit opt-in backed either by a trusted-proxy secret or Tailscale's LocalAPI /localapi/v0/whois socket (explicitly rejecting missing identities and LoginName: "tagged-devices", while noting the pre-2025 caveat that Tailscale LocalAPI is not a formally versioned public HTTP contract outside Go's LocalClient), retain strict Host allowlisting against DNS rebinding, and enforce Sec-Fetch-Site: same-origin / none (with Origin fallback) on all mutating browser routes. Third, scrub all personal hardcoding (~/luka-brain, Luka Kljajic, HireAI, personal A1/A3 slots) and ship luka-hub doctor to verify git >= 2.48, node >= 24, sandbox tools, and auth readiness on clean machines. [1][2][3][4][5][6][7][8][9][10][11][12][13][14][15]
Scope, Privacy, Documentation, Licensing, and Releases: Publish an explicit NON_GOALS.md committing luka-hub to single-user local-first operation—multi-tenant SaaS adds Postgres, RBAC, hosted VM billing, and compliance overhead that even funded tools like Warp Oz and OpenHands wall off into separate commercial cloud offerings. Ship with zero telemetry by default (matching Ghostty's high-trust open-source model: no accounts, no analytics pings) alongside a plain-English PRIVACY.md clarifying that local code never leaves the user's machine except through their own chosen LLM providers, plus a manual redacted diagnostics export for bug reports. Separate human contributor docs (README.md, 2-minute Quickstart, CONTRIBUTING.md, SECURITY.md, ARCHITECTURE.md) from concise agent maps (AGENTS.md). For licensing, developer tools in 2026 split between MIT (Ghostty, Sculptor, OpenHands SDK), Apache-2.0 (ACP, Apple container, Vibe Kanban), and AGPL-3.0 (Claude Squad, Mux, Opcode): Apache-2.0 fits luka-hub best because local developer tools rely on adoption on corporate laptops (where AGPL frequently triggers legal blocks) while Apache-2.0 adds explicit patent protection over MIT. Finally, automate versioning and releases with release-please over squash-merged Conventional Commits rather than Changesets: while Changesets excels for multi-package npm libraries with many human PR authors, AI agents format Conventional Commit titles effortlessly, letting release-please maintain a single Release PR whose merge tags a release and triggers the signed macOS DMG → notarytool → Sparkle appcast.xml → Homebrew Cask pipeline (gated so failed notarization never mutates the tap). [1][2][3][4][5][6][7][8][9][10][11][12][13][14][15]
3.6 Keeping It Lean Over Time
When AI coding agents write most of the code, entropy accumulates measurably unless countered mechanically. GitClear's commercial code-analytics study of 623 million code changes from 2023 to mid-2026 ("The Maintainability Gap", reported July 2026) found that refactoring (moved lines) dropped 70% from 2022 levels, legacy updates (>1-year-old code) fell 74%, duplicated 5+ line blocks jumped 81%, and unevaluated error catches climbed 47%—even while senior power users who actively enforce structure still shipped more durable code. Independently, Larridin's early-2026 industry benchmark measured AI-authored code turning over at 1.8–2.5x the rate of human-written code (healthy target <1.5x, 30-day turnover <15%). [1][2][3][4][5][6][7][8][9][10][11][12][13][14][15]
Four habits keep luka-hub lean over multi-year growth (wired into concrete CI tools in Section 5). First, ratchet legacy debt monotonically using Imbue Sculptor's ratchets.toml pattern so existing giant files and lint counts can only shrink, never expand. Second, replace manual cleanup Fridays with a weekly automated "Janitor" Auto-run (mirroring OpenAI's continuous garbage-collection agents) that runs knip (dead code/exports/dependencies—note ts-prune is archived and recommends Knip), jscpd clone checks, and doc-link verification to open small <150-LOC cleanup PRs. Third, establish a quarterly feature-deletion rule: because vertical feature slices isolate code cleanly, any optional feature with high maintenance/QA friction and minimal usage enters a one-minor-release deprecation notice and is deleted wholesale—with immediate audit candidates being luka-hub's custom grok GitHub drop-box polling bridge (HUB_DROP_REPO / ETag / YAML frontmatter) and hardcoded multi-account slot logic once generic provider profiles and ACP land. Fourth, run /doctor prompt-audit and /claude-api harness-audit semi-annually as models improve to strip obsolete scaffolding. [1][2][3][4][5][6][7][8][9][10][11][12][13][14][15]
4. Incremental Migration Plan (One PR Per Slice)
This 18-PR sequence requires no full rewrite, keeps main green and usable after every merge, and never blocks ongoing UI work. It starts directly by freezing and slicing server.ts, App.tsx, and styles.css by feature (PRs 1–11), then hardens public security and data reliability (PRs 12–15), and finishes by shipping production Mac and iOS pipelines (PRs 16–18).
PR
Phase
Target luka-hub Surface
Concrete Slice Description
Payoff / Risk
Done-When Test
PR 1
Split Prep
Root config, AGENTS.md, CLAUDE.md, .github/workflows
Add Turborepo v2 (turbo.json), dependency-cruiser, knip, jscpd, and ratchets.toml freezing current line counts of server.ts, App.tsx, and styles.css as ceilings. Trim AGENTS.md to ~100-line map; update CLAUDE.md to @AGENTS.md + Claude notes.
High / Very Low
CI fails if a test commit adds +1 line to server.ts or introduces a circular import; turbo run test --filter=...[origin/main] passes green.
PR 2
Split server.ts
New packages/contracts, apps/server/src/infra/
Create packages/contracts (@hono/zod-[span_253](start_span)[span_253](end_span)openapi base schemas + OpenAPI emitter). Extract single infra/db.ts (DatabaseSync wrapper), infra/auth.ts, infra/errors.ts, and infra/http.ts (/health, /openapi.json) from server.ts with zero route behavior change.
High / Low
All existing Vitest + QA smoke tests pass; GET /openapi.json returns valid OpenAPI 3.1 JSON; server.ts line ratchet drops.
PR 3
Split server.ts
apps/server/src/modules/{accounts,notifications,attachments}
Strangler-fig extract the 3 lowest-coupling route groups + their flat sibling files out of server.ts into vertical module folders (routes.ts, service.ts, queries.ts, index.ts) mounted via .route().
High / Low
Contract tests assert identical HTTP status/JSON for every moved endpoint; dependency-cruiser passes with 0 cross-module imports; server.ts shrinks ~1,500–2,000 LOC.
PR 4
Split server.ts
apps/server/src/modules/brain
Extract Global Brain (STATE.md, ADRs, ideas, personas) and research routes/files into modules/brain; parameterize ~/luka-brain behind HUB_BRAIN_DIR (preserving current default for existing install).
High / Low
Unit tests pass against a temp HUB_BRAIN_DIR; Sync Brain, Draft ADR, and Update STATE pass end-to-end QA; server.ts shrinks ~1,500 LOC.
PR 5
Split server.ts
apps/server/src/modules/{repos,worktrees} + packages/core/src/git/
Extract repo registration, git diffs, PR helpers, and worktrees into vertical modules. Enable worktree.useRelativePaths true and add serialized per-repo merge queue with git merge-tree conflict preview.
Very High / Med
Integration test merges 2 concurrent worktree branches on one temp repo: merge queue serializes cleanly with zero .git/index.lock errors; server.ts shrinks ~2,000 LOC.
PR 6
Split server.ts
apps/server/src/modules/{threads,runs}
Extract thread CRUD, SQLite-backed run queue, and streaming into vertical slices. Add append-only run_events(run_id, seq, type, payload_json), SSE Last-Event-ID subscribe-before-replay, 15s heartbeats, and process.kill(-pid) group cancellation.
Very High / Med
Automated SSE test disconnects mid-run, reconnects with Last-Event-ID, asserts strictly contiguous zero-gap replay; cancel test confirms zero orphan child PIDs; server.ts shrinks ~3,500 LOC.
PR 7
Split server.ts
apps/server/src/modules/{auto-runs,updates} & app.ts
Extract auto-runs (moving progress tracking to structured JSON state) and updates routes. Remove relocated flat server files; replace server.ts with <150-LOC app.ts; enable max-lines: 400 across apps/server/src/.
Very High / Low
server.ts deleted (app.ts < 150 LOC); knip reports 0 unused server files; full headless-Chrome QA suite matches baseline.
PR 8
Split App.tsx
apps/web/src/shared/ + packages/contracts
Generate typed TS API client (openapi-typescript) from openapi.json. Mount QueryClientProvider (TanStack Query + IndexedDB persistence) and a minimal Zustand UI store inside App.tsx with zero visual changes.
High / Low
Renaming any OpenAPI response field fails tsc in apps/web; web app builds and passes screenshot craft checks with 0 pixel regressions.
PR 9
Split styles.css
apps/web/src/styles/ (styles.css 4,100 LOC)
Move color, spacing, and typography variables into Tailwind v4 @theme and @layer base (tokens.css). Split remaining custom rules into per-feature CSS files imported only by their feature, tightening the global CSS ratchet.
High / Low
Visual screenshot gallery (Dark Graphite + Light Mode across Desktop, iPad, iPhone) passes craft checks; global CSS < 400 LOC.
PR 10
Split App.tsx
apps/web/src/features/{composer,diff-drawer,brain,auto-runs,settings}
Extract 5 major UI domains and their useState/useEffect hooks out of App.tsx into isolated vertical feature slices using TanStack Query mutations and eslint-plugin-boundaries (peer features forbidden).
Very High / Med
App.tsx drops by >4,500 LOC; eslint-plugin-boundaries & dependency-cruiser pass with 0 cross-feature imports; interactive headless-Chrome QA passes.
PR 11
Split App.tsx
apps/web/src/features/{workspace-hub,thread-timeline,mascot}
Extract remaining views and shared SSE delta subscription (lastSyncSeq) into features/. Shrink App.tsx to <250-LOC layout shell; enforce max-lines: 350 across all apps/web/src/.
Very High / Low
App.tsx < 250 LOC and < 10 hooks; two parallel test agents edit features/brain and features/diff-drawer simultaneously with zero merge conflicts.
PR 12
Public Security
apps/server/src/infra/auth.ts, infra/listeners.ts
Close Tailscale auth flaws: fail closed on headerless/tagged-node requests, auto-generate local bearer token (0600/Keychain) + optional Tailscale LocalAPI whois verifier, enforce Sec-Fetch-Site CSRF check, and add 0600 Unix Domain Socket listener.
Critical / Med
Security test matrix passes: forged Tailscale-User-Login → 403; headerless tagged-node request → 403; foreign Host → 403; cross-site POST → 403; valid token/whois → 200.
PR 13
Data & Runtime
Root package.json, apps/server[span_377](start_span)[span_377](end_span)/src/infra/db/
Upgrade engines.node to >=24.15.0 (LTS, flagless node:sqlite). Enable WAL, synchronous=NORMAL, BEGIN IMMEDIATE, STRICT, numbered user_version migrations, and pre-migration + daily VACUUM INTO backups.
High / Low
Live WAL backup test inserts rows without checkpointing, runs VACUUM INTO, opens snapshot read-only in a fresh handle, and asserts 100% row integrity.
PR 14
Sandbox & Harness
packages/core/src/{sandbox,adapters,telemetry}/
Wrap interactive runs in @anthropic-ai/sandbox-runtime (srt) by default; flip HUB_ALWAYS_EDIT default to safe sandboxed mode; wire Claude Agent SDK fail-closed PreToolUse hooks (onFailure: "block", settingSources: []), Codex App Server & ACP v1 adapters, SecretRegistry, StuckDetector, and OTel gen_ai.* metrics. Add opt-in Docker / Apple container 1.0 VM backend for unattended Auto-runs.
Critical / Med
Red-team sandbox test confirms Tier-1 agent cannot write ~/.ssh, .git/hooks, or .claude/settings.json and cannot reach unapproved domains; stuck-loop test halts after 4 identical calls; Tier-2 executes unattended Auto-run in container/VM.
PR 15
Public OSS
Repo root, ops/, docs/, .github/workflows
Scrub personal strings (Luka Kljajic, HireAI, hardcoded A1/A3 slots). Add luka-hub doctor, Apache-2.0 LICENSE, SECURITY.md, PRIVACY.md, NON_GOALS.md, CONTRIBUTING.md, and release-please workflow.
High / Low
Clean macOS & Linux CI matrix installs from scratch, runs luka-hub doctor, and boots a workspace with zero personal env vars set.
PR 16
Mac Prod
apps/mac/, .github/workflows/release-mac.yml
Add SMAppService.agent LaunchAgent bundling signed Node 24 runtime (arm64 SEA or universal binary), Data Protection Keychain, Sparkle 2 EdDSA updater, Developer ID inside-out signing + notarytool stapled DMG CI, and Homebrew Cask tap automation.
High / Med
Fresh non-admin macOS VM downloads notarized DMG, passes spctl --assess --type execute, registers LaunchAgent in System Settings Login Items, and verifies Sparkle signed appcast dry-run.
PR 17
Apple Core
New packages/apple-kit/, apps/ios/
Create shared Swift Package with apple/swift-openapi-generator client, SSE Last-Event-ID client, GRDB/SQLiteData read cache + offline outbox, MetricKit diagnostics, and controller-level is[span_224](start_span)[span_224](end_span)Demo Demo Mode.
High / Med
swift test passes offline cache + idempotent outbox replay suite; iOS Simulator in Airplane Mode with Demo Mode renders interactive threads, approvals, and diffs cleanly.
PR 18
iOS Prod
apps/ios/ (+ optional ops/apns-relay/)
Replace core WKWebView Hub, Thread Stream, and Approval screens in apps/ios with native SwiftUI views backed by packages/apple-kit, wire optional stateless APNs relay for Live Activities, pass VoiceOver & Dynamic Type audit, and ship TestFlight → App Store.
High / Med
App passes iOS Simulator UI tests, VoiceOver/Accessibility Inspector audit, offline launch test, and Guideline 4.2 / 2.1 preflight checklist.

5. Guard Rails So the Structure Cannot Decay
Prose guidelines cannot hold an architecture together when agents open dozens of PRs per week; mechanical CI enforcement with remediation-rich error messages can. Two 2026 empirical datasets—GitClear's 623M-change study and Ultracite's TypeScript cycle and agent rule-gaming study—pinpoint the exact failure modes (luka-hub's guard rails must block duplication, swallowed errors, barrel-induced cycles, and single-file linter workarounds). [1][2][3][4][5][6][7][8][9][10]
Exact Rules, Tools, and Remediation Messages
Every linter and structural test in luka-hub should emit a concrete fix instruction into stderr (following OpenAI's Harness Engineering practice) so agents self-correct in one turn instead of guessing or hacking around checks.
Guard Rail Category
Tooling
Exact Rules Applied to luka-hub
Remediation Hint Emitted to Agents
Package-Level Boundaries
Turborepo v2 turbo boundaries
Tag workspaces (contracts, core, server, web). Ban ../../ relative escapes across packages; ban importing undeclared/hoisted phantom dependencies; ban web depending on core or server.
"Declare dependency in package.json or move shared types into packages/contracts."
Folder & Slice Boundaries
dependency-cruiser (CI) + eslint-plugin-boundaries (in-editor)
1. server-module A → NEVER server-module B internals (communicate via infra/events or explicit orchestrator). 2. web-feature A → NEVER web-feature B. 3. Only infra/db may import node:sqlite. 4. Zero circular dependencies (circular: true). 5. Zero orphan production modules. 6. Every file in shared/ must have ≥2 dependents (numberOfDependentsLessThan: 2).
"Cross-feature import blocked. Move genuinely shared logic (used by 2+ features) into shared/, or pass data via packages/contracts."
Barrel & Type-Only Hygiene
ESLint import-x/no-cycle + custom no-internal-barrels + @typescript-eslint/consistent-type-imports
Allow index.ts ONLY at package roots and top-level modules/<x>/index.ts / features/<x>/index.ts; forbid re-export barrels inside subdirectories; require import type for type-only imports.
"Import directly from the declaring file (e.g., ./queries.ts), not an internal barrel; use import type for types."
File & Complexity Budgets + Ratchets
ESLint max-lines, max-lines-per-function, complexity + scripts/check-ratchets.mjs (ratchets.toml)
New/migrated files: max 350 LOC (apps/web), 400 LOC (apps/server, packages/core), 80 LOC/function, cyclomatic complexity ≤15. Legacy files (server.ts, App.tsx, styles.css) locked in ratchets.toml during migration: CI fails if line count grows by even 1 line and auto-ratchets down as slices move out.
"File exceeds budget. Extract a cohesive helper or new vertical slice; do not disable max-lines."
Dead Code & Unused Deps
knip v6 (--treat-config-hints-as-errors)
Fail CI on any unused file, unused export, unused type, or unused/unlisted npm dependency across all workspaces (., packages/*, apps/*). Reject archived ts-prune.
"Run npx knip and delete unused files, exports, or deps rather than adding ignore patterns."
Duplicate / Clone Control
jscpd (--min-lines 5 --min-tokens 50 --threshold 3)
Fail CI if exact/renamed token duplication exceeds 3% across apps/ and packages/, targeting the +81% AI copy-paste surge.
"Duplicate block detected. Extract shared logic into a module helper or shared/."
Contract & Schema Drift
OpenAPI snapshot diff + swift-openapi-generator verify
CI regenerates packages/contracts/openapi.json, TS client, Swift client, and docs/generated/db-schema.md, failing on git diff --exit-code if stale. Breaking removals require feat!: + migration note.
"Schema changed without updating generated artifacts. Run npm run generate:contracts and commit."
Error-Swallowing Guard
ESLint no-empty + custom no-unlogged-catch rule
Reject empty catch {} blocks or catches that swallow errors without structured logging or re-throwing (countering GitClear's +47% AI error-hiding spike).
"Every catch must handle, log with structured context, or re-throw the error."
Agent Docs & Xcode Format
Custom scripts/check-docs.mjs + xcrun xcprojformatter (Xcode 27.2+)
Cap root AGENTS.md at ≤120 lines; verify every backticked path in AGENTS.md and docs/ARCHITECTURE.md exists on disk; verify project.xcproj formatting matches xcprojformatter.
"Broken path in AGENTS.md or file exceeds 120-line map budget. Move detailed specs into docs/."

Fast Affected-Only CI Pipeline
Slow CI degrades AI coding-agent autonomy because agents skip or time out waiting on 20-minute suites. Split .github/workflows into three tiers driven by Turborepo content-aware caching (turbo query affected / --filter=...[origin/main] with fetch-depth: 2): [1][2][3][4][5][6][7][8][9][10][11][12][13][14][15][16][17][18][19][20][21][22][23][24][25]
1. Local & PR Fast Gate (<90 seconds): Runs on every PR for affected workspaces only—turbo boundaries, turbo run typecheck lint test --filter=...[origin/main], dependency-cruiser, knip, jscpd, ratchets.toml, and contract-freshness check.
2. PR Integration Gate (2–5 minutes, path-filtered): Triggers apps/web headless-Chrome craft and screenshot regression checks only when apps/web or packages/contracts changes; triggers macOS runner swift test / xcodebuild only when packages/apple-kit, apps/mac, apps/ios, or packages/contracts changes.
3. Nightly & Weekly Maintenance: Full-matrix sandbox red-team suite, SQLite live WAL VACUUM INTO integrity test, and a weekly automated Janitor Auto-run that resolves knip hints, broken doc links, and stale worktree scripts via small single-purpose PRs.
6. The One Big Decision on the Apple Apps
Because luka-hub already ships ~8,000 lines of Swift across apps/mac (~5-file AppKit shell around WKWebView) and apps/ios (SwiftUI shell + native composer, voice, widget, Live Activity around a WKWebView core), deciding how far to push native Apple UI is the defining product and maintenance fork.
Dimension
Option A: WebView Wrapper on Both Mac & iOS (Status Quo Polished)
Option B: 100% Native AppKit/SwiftUI on Both Mac & iOS
Option C (Recommended): Asymmetric Split — Hybrid Mac (apps/mac) + Native-First SwiftUI iOS (apps/ios)
Mac Feel & Craft
Acceptable chrome, but menus, tabs, and keyboard focus require constant JS bridge upkeep
Best possible Mac craft (Ghostty-class)
~90% of native Mac feel: native AppKit windows, sidebar, tabs, menus, global voice hotkey, Sparkle 2, Keychain, plus zero-latency local web canvas for rich Markdown, diffs, and mascot
iPhone Feel & Offline UX
Slow cold start over Tailscale; white flashes on older iOS; weak offline browsing
Instant launch, native Liquid Glass, full offline SQLite, effortless VoiceOver/Dynamic Type
True native iPhone companion: instant launch from GRDB/SQLiteData cache, offline voice/prompt/approval outbox, Liquid Glass, VoiceOver, Widgets, and Live Activities
iOS App Store Review Risk
High (Guideline 4.2 Minimum Functionality rejection risk)
Low (with Guideline 2.1 Demo Mode)
Low: core mobile flows (Hub, Thread Stream, Approvals, Composer, Voice, Diffs) are native SwiftUI + Demo Mode
Solo + AI Maintenance Tax
Lowest (~1 UI codebase: React)
Unsustainably High (~3 full UIs: React Web for Linux/browser + macOS AppKit/SwiftUI + iOS SwiftUI; rebuilding streaming Markdown, syntax diffs, and animations in Swift)
Balanced: 1 rich desktop/web canvas (apps/web serves browser, Linux/WSL2, and apps/mac) + 1 focused 5-screen native iOS companion (apps/ios) sharing one OpenAPI contract
AI Coding Agent Velocity
Highest (TypeScript/React has the deepest AI training corpus and instant headless-Chrome QA)
Slowest (smaller public Swift corpus and slower Xcode build loops, though improved by Opus 4.6+ and Xcode 27.2 JSON projects)
High on desktop/web features (TS + Chrome QA) while keeping Swift scope small, strictly typed via swift-openapi-generator, and validated via xcodebuild/Xcode MCP

Recommendation: Option C — Asymmetric Split (Hybrid Mac + Native-First iOS)
On macOS (apps/mac), hybrid wins decisively at solo+AI scale. Desktop luka-hub's most demanding screens are dense developer canvases—streaming token timelines, multi-file syntax-highlighted diff drawers, Markdown tables, interactive tool-call cards, and the animated mascot. apps/web already delivers these with React 19, Tailwind 4, Radix, and Motion while keeping luka-hub usable in browsers on Linux and WSL2. Hosting that local web canvas inside a thin, disciplined AppKit/SwiftUI shell (native window chrome, translucent sidebar, menus, global push-to-talk hotkey, Keychain, SMAppService LaunchAgent, Sparkle 2) gives Mac users a calm, lightweight workstation—beating Electron on memory and binary size via system WKWebView—without duplicating every desktop feature in Swift. [1][2][3][4][5][6][7][8][9][10]
On iOS (apps/ios), native-first wins for opposite ergonomic and distribution reasons. On a phone, users are not editing 15-file refactors side by side; they perform five high-frequency companion actions: checking active agents, approving or denying sandbox prompts, dictating voice notes or quick tasks, reviewing concise diffs to merge/discard, and browsing STATE.md/brain notes offline. apps/ios already maintains ~8,000 lines of Swift (native composer, voice, widget, Live Activity) to compensate for WKWebView limits. Replacing the remaining core WKWebView hub, thread, and approval screens with native SwiftUI views backed by packages/apple-kit (swift-openapi-generator + GRDB/SQLiteData cache + offline outbox) removes fragile JS↔Swift bridging, clears Guideline 4.2 review risk, unlocks effortless VoiceOver and Dynamic Type, and makes the iPhone app genuinely reliable on airplanes or flaky cellular links. (For occasional oversized HTML artifacts or huge formatted diffs, opening a single isolated WKWebView—or iOS 26's native SwiftUI WebView with .webViewContentBackground(.hidden)—remains completely Guideline 4.2-safe.) [1][2][3][4][5][6][7][8][9][10]
Cost of Option C
Upfront implementation takes roughly 2–3 focused weeks (PRs 16–18 in Section 4) to create packages/apple-kit, convert apps/ios's core screens to SwiftUI with Demo Mode, and ship the notarized macOS DMG + Sparkle 2 + Homebrew Cask release pipeline. Direct recurring costs are $99/year for the Apple Developer Program (required for Developer ID notarization, TestFlight, iOS App Store, and APNs .p8 push keys) plus roughly $0–$5/month on Cloudflare Workers if operating the optional zero-log stateless APNs relay. Ongoing feature tax stays bounded: desktop-only power features require zero Swift edits because apps/mac inherits them immediately from apps/web, while mobile-relevant endpoints automatically regenerate Swift types from packages/contr[span_348](start_span)[span_348](end_span)[span_350](start_span)[span_350](end_span)acts. [1][2][3][4][5][6][7][8][9][10]
What Would Change This Answer
7. Sources
Sources published before 2025 are explicitly tagged (pre-2025); vendor case studies and practitioner benchmarks are distinguished from official documentation and independent empirical research.
Source
Title / Topic
Date
Classification
URL
luka-hub Repository
kljajic-luka/luka-hub README, root structure, security & agent defaults
Accessed Dec 2026
Primary Project Source
https://github.com/kljajic-luka/luka-hub
OpenAI Engineering
Harness engineering: leveraging Codex in an agent-first world
Feb 11, 2026
Primary Engineering Blog (vendor case study)
https://openai.com/index/harness-engineering/
OpenAI Engineering
Unlocking the Codex harness: how we built the App Server
Feb 4, 2026
Primary Engineering Blog
https://openai.com/index/unlocking-the-codex-harness/
OpenAI Developers
Codex as a platform: build on the open agent harness
2026
Primary Vendor Docs
https://developers.openai.com/blog/codex-as-a-platform
Anthropic Research
Making Claude Code safer with sandboxing
Oct 20, 2025
Primary Engineering Blog
https://www.anthropic.com/research/claude-code-sandboxing
Anthropic Docs
Claude Code Sandboxing & Sandbox Environments (@anthropic-ai/sandbox-runtime)
2026
Primary Official Docs
https://code.claude.com/docs/en/sandboxing ; https://code.claude.com/docs/en/sandbox-environments
Anthropic Docs
Claude Code Hooks Reference & TypeScript Agent SDK Releases (v0.3.346)
Dec 2026
Primary Official Docs / Releases
https://code.claude.com/docs/en/hooks ; https://github.com/anthropics/claude-agent-sdk-typescript/releases
Anthropic Research
Effective harnesses for long-running agents
Nov 26, 2025
Primary Engineering Blog
https://www.anthropic.com/research/effective-harnesses-for-long-running-agents
Anthropic Research
Harness design for long-running apps (Planner/Generator/Evaluator)
2026 (exact month unverified)
Primary Engineering Blog
https://www.anthropic.com/research/harness-design-long-running-apps
InfoQ / Lance Martin (Anthropic)
Anthropic Urges Developers to Strip Outdated Structure from Agent Harnesses (Unhobbling agent harnesses, Dec 8, 2026)
Dec 10, 2026
News Coverage of Vendor Playbook
https://www.infoq.com/news/2026/12/anthropic-agent-harnesses/
QuintAI Security Review
Claude Code security risks: 36 published advisories since 2025
Apr 30 / Updated Oct 31, 2026
Independent Security Review (citing GitHub advisories)
https://quintai.dev/blog/claude-code-security-risks
Harness Engineering
Claude Code v2.1.325 sandbox autoAllowBashIfSandboxed default revert
Nov 24, 2026
Secondary Changelog Analysis
https://harness-engineering.fr/en/blog/claude-code-sandbox-permissions/
Zed & JetBrains
Agent Client Protocol (ACP) & Partnership Announcement
Aug–Oct 2025 / 2026
Primary Official Spec & Blog
https://zed.dev/acp ; https://blog.jetbrains.com/ai/2025/10/jetbrains-zed-open-interoperability-for-ai-coding-agents-in-your-ide/
OpenHands (Wang et al.)
The OpenHands Software Agent SDK: A Composable and Extensible Foundation for Production Agents (MLSys 2026)
Nov 5, 2025 / Revised Apr 22, 2026
Peer-Reviewed / Preprint (arXiv:2511.03690v2)
https://arxiv.org/abs/2511.03690
Imbue Sculptor
imbue-ai/sculptor open-source repo & product docs (MIT, ratchets.toml)
Oct 2025 / 2026
Primary Source Code & Docs
https://github.com/imbue-ai/sculptor ; https://imbue.com/product/sculptor
Conductor & Nimbalyst
Conductor Git Worktrees Docs & Meta Acquisition / Cloud Shutdown Update
2025–Dec 7, 2026
Primary Docs & Industry Tracker
https://www.conductor.build/docs/concepts/git-worktrees ; https://nimbalyst.com/blog/best-agent-management-tools-2026/
Warp & Cursor
Warp Launches Oz (Feb 10, 2026) & Cursor Background/Cloud Agents (Nov 11, 2026)
Feb–Nov 2026
Primary Announcement & Technical Overview
https://www.warp.dev/newsroom/2026/2/10/warp-launches-oz-the-orchestration-platform-for-cloud-coding-agents ; https://www.simular.ai/articles/cursor-background-agents
AGENTS.md (Linux Foundation AAIF)
AGENTS.md Specification & Claude Code Conditional Discovery Guide
Sep–Oct 2026
Primary Standard & Tooling Audit
https://agents.md/ ; https://www.bodegaone.ai/blog/what-is-agents-md
GitClear & Larridin
AI Copilot Code Quality (2025, 211M LOC), The Maintainability Gap (Jul 2026, 623M changes), Code Turnover Rate (2026)
Feb 2025 – Jul 2026
Commercial Empirical Research / Industry Benchmarks
https://www.gitclear.com/ai_assistant_code_quality_2025_research ; https://leaddev.com/ai/code-maintainability-plummets-in-the-ai-coding-era ; https://larridin.com/developer-productivity-hub/code-turnover-rate-ai-quality-metric
Ultracite Research & Joe Brown
Import Cycles & Barrel Files in TypeScript (Oct 2026) & Barrel Build Benchmark (Aug 2, 2026)
Aug–Oct 2026
Independent Empirical Study & Benchmark
https://www.ultracite.ai/research/import-cycles ; https://joebrown.io/notes/typescript-barrel-files-performance
Monorepo & Hygiene Tooling
Turborepo Boundaries, Knip v6 (ts-prune archived), jscpd, dependency-cruiser, Nx, eslint-plugin-boundaries
2025–2026
Primary Tool Documentation
https://github.com/vercel/turborepo/discussions/9435 ; https://knip.dev/features/monorepos-and-workspaces ; https://knip.dev/explanations/comparison-and-migration ; https://jscpd.dev/ ; https://sverweij.github.io/dependency-cruiser/ ; https://nx.dev/docs/kb/enforce-module-boundaries ; https://www.jsboundaries.dev/docs/overview/
Hono & Apple Swift OpenAPI
@hono/zod-openapi Docs & apple/swift-openapi-generator v1.14.4
Nov 2026
Primary Official Docs / Releases
https://www.npmjs.com/package/@hono/zod-openapi ; https://github.com/apple/swift-openapi-generator/releases
Node.js Official Docs & Platformatic
Node 22 → 24 LTS, node:sqlite Backup API, SEA (--build-sea), VACUUM INTO & @platformatic/sqlite-js-stream
2025–Nov 2026
Primary Docs & Engineering Blog
https://nodejs.org/en/blog/migrations/v22-to-v24 ; https://beta.docs.nodejs.org/sqlite/backup ; https://nodejs.org/api/single-executable-applications.html ; https://flaviocopes.com/node-sqlite/ ; https://blog.platformatic.dev/sqlite-js-stream-litestream-nodejs
Sync Engine Architecture
Rebuilding Linear's delta sync (Aug 18, 2026), Scaling Linear (Jun 2023, pre-2025), Figma Multiplayer (2019, pre-2025), Zed DeltaDB, Zero, ElectricSQL, PowerSync
2019–Aug 2026
Primary Engineering Blogs & Docs
https://linear.app/now/rebuilding-delta-sync-read-path ; https://linear.app/now/scaling-the-linear-sync-engine ; https://madebyevan.com/figma/ ; https://delta.dev/blog/fine-grained-version-control-for-agents ; https://zero.rocicorp.dev/ ; https://electric.ax/docs/sync/reference/alternatives ; https://powersync.com/blog/electricsql-vs-powersync
Tailscale Docs & Audits
Tailscale Serve (Jan 14, 2026), ClawPatrol #316 (May–Sep 2026), Gravedecay #149 (2026), Tailscale LocalAPI (Dec 26, 2024, pre-2025)
Dec 2024 – Dec 2026
Primary Docs & Public Security Issues
https://tailscale.com/docs/features/tailscale-serve ; https://github.com/denoland/clawpatrol/issues/316 ; https://github.com/projectmushroom/gravedecay/issues/149 ; https://dorianmonnier.fr/posts/2024-12-26-tailscale-localapi/
OpenTelemetry
GenAI Observability & open-telemetry/semantic-conventions-genai
May–Oct 2026
Primary Open Standard
https://opentelemetry.io/blog/2026/genai-observability/ ; https://github.com/open-telemetry/semantic-conventions-genai
Apple Developer Documentation
App Review Guidelines, SMAppService, TN3137 Mac Keychains, Notarizing macOS Software, MetricKit, Xcode 27.2 JSON project.xcproj
2025–Nov 2026
Primary Official Docs
https://developer.apple.com/app-store/review/guidelines/ ; https://developer.apple.com/documentation/servicemanagement/smappservice ; https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains ; https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution ; https://developer.apple.com/documentation/metrickit ; https://developer.apple.com/documentation/xcode/updating-your-xcode-project-configuration-file-format
Apple Open Source
apple/container v1.0.0 & apple/container-examples (containerization-sandboxy)
Jun 9, 2026
Primary Official Repo
https://github.com/apple/container ; https://github.com/apple/container-examples/
Sparkle & macOS Distribution
Sparkle 2 Documentation & Automated Sparkle + Notarization GitHub Workflow
Sep 5, 2025 – 2026
Primary Docs & Practitioner Guide
https://sparkle-project.org/documentation/ ; https://blog.rampatra.com/automatically-generate-appcast-xml-and-dmg-files-for-your-mac-app-updates
Ghostty (Mitchell Hashimoto)
About Ghostty & macOS GUI Complexity Notes (Sep 29, 2024, pre-2025)
Sep 2024 – Dec 2026
Primary Project Docs & Author Post
https://ghostty.org/docs/about ; https://hachyderm.io/@mitchellh/113223313790728093
Architecture Classics
Jimmy Bogard Vertical Slice Architecture (2018, pre-2025), Chris Richardson Modular Monolith (May 2024, pre-2025), Oskar Dudycz Event Store Positions (Oct 2021, pre-2025)
2018–2024 (pre-2025)
Foundational Practitioner References
https://www.jimmybogard.com/vertical-slice-architecture/ ; https://microservices.io/post/architecture/2024/05/13/how-modular-can-your-monolith-go-part-7-no-such-thing-as-a-modular-monolith.html ; https://event-driven.io/en/lets_talk_about_positions_in_event_stores/
SSE, Self-Hosted APNs & Releases
Resumable Agent SSE, Self-Hosted iPhone Push Notifications, Release Please Guide
2025–2026
Engineering Blogs & Tool Guides
https://camelai.com/blog/resumable-ai-agent-streaming-network-disconnects ; https://pocketalert.app/blog/self-hosted-iphone-push-notifications ; https://www.releasepad.io/blog/release-please/


1. https://nodejs.org/en/blog/migrations/v22-to-v24 (Node.js v22 to v24)
2. https://tailwindcss.com/docs/theme (Theme variables - Core concepts - Tailwind CSS)
3. https://dev.to/arvik1982/looking-for-a-strict-code-review-react-19-ts-zustand-tanstack-query-react-typescript-2ii7 (Looking for a Strict Code Review: React 19 + TS + Zustand +)
4. https://developer.apple.com/documentation/servicemanagement/smappservice (SMAppService | Apple Developer Documentation)
5. https://perceptiaai.com/blog/apple-guideline-4-2-minimum-functionality/ (Apple Guideline 4.2: Why Web-Wrapper Apps Get Rejected)
6. https://www.reddit.com/r/iOSProgramming/comments/1r09fbp/designing_a_longlived_swiftui_app_core_data/ (Designing a long-lived SwiftUI app: Core Data, SwiftData, or ... - Reddit)
7. https://http.dev/last-event-id (Last-Event-ID - Expert Guide to HTTP headers)
8. https://community.home-assistant.io/t/doorbell-companion-native-full-screen-video-calls-for-home-assistant-doorbells-android-ios-beta/1036897 (Doorbell Companion - native full-screen video calls for Home)
9. https://pocketalert.app/blog/self-hosted-iphone-push-notifications (Reliable push alerts on iPhone from a self-hosted stack - Pocket Alert)
10. https://www.csa.ch/en/blog/architectures-in-comparison-onion-or-vertical-slice (Architectures in Comparison: Onion or Vertical Slice?)
11. https://www.reddit.com/r/dotnet/comments/1iysrq4/what_are_your_experience_with_clean_architecture/ (What are your experience with Clean Architecture vs Vertical slice)
12. https://kurrentdb.kurrent.io/files/424de8ade8c2e683bdb9ada225ea6a3fea330359.pdf (Beginners Guide To Event Sourcing - Kurrent.io)
13. https://strapi.io/blog/turborepo-guide (Turborepo Guide: Manage Multiple Frontends Faster - Strapi)
14. https://www.stefanos-lignos.dev/posts/nx-module-boundaries (Three Ways to Enforce Module Boundaries and Dependency Rules)
15. https://stevekinney.com/courses/enterprise-ui/architectural-linting-exercise (Exercise 6: Architectural Linting | Enterprise UI | Steve Kinney)
16. https://www.simular.ai/articles/cursor-background-agents (Cursor Background Agents (Now Cloud Agents): A 2026 Guide)
17. https://www.clickittech.com/ai/cursor-ai-architecture/ (Cursor AI System Design and Architecture - ClickIT)
18. https://www.warp.dev/oz (Oz Cloud Agent Platform: Every agent at your command - Warp)
19. https://rywalker.com/research/warp-oz (Warp Oz | Ry Walker Research)
20. https://memu.pro/blog/agent-client-protocol-cross-platform-memory (Agent Client Protocol (ACP): How It Works in 2026 - MemU Blog)
21. https://arxiv.org/pdf/2511.03690 (The OpenHands Software Agent SDK: A Composable and ... - arXiv)
22. https://www.totalum.app/blog/best-ai-coding-agents-2026 (Best AI Coding Agents in 2026: The 8 Picks (and the Deploy Layer)
23. https://memu.pro/blog/agent-client-protocol-cross-platform-memory (Agent Client Protocol (ACP): How It Works in 2026 - MemU Blog)
24. https://arxiv.org/pdf/2511.03690 (The OpenHands Software Agent SDK: A Composable and ... - arXiv)
25. https://www.totalum.app/blog/best-ai-coding-agents-2026 (Best AI Coding Agents in 2026: The 8 Picks (and the Deploy Layer)
