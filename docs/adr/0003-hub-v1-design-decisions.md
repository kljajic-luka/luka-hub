# 0003. Hub v1 Design Decisions

Date: 2026-12-06
Status: Accepted — supersedes draft defaults in ADR-0001

## Context

During the kickoff architecture interview, Luka defined how `luka-ai-hub` should work day-to-day across iPad, iPhone, and a personal always-on Windows/WSL2 PC (with an upcoming Mac Mini 16 GB Apple Silicon):

- **Goal ("every project is one company")**: One personal app for roughly 50% brainstorming/planning/ideas and 50% multi-repo coding, with a shared knowledge base that is cleanly decoupled from the hub's own source repository.
- **Zero extra API spend in v1**: Rely strictly on existing personal subscriptions via host CLIs (`$0/month` extra API cost).
- **Strict personal-only isolation**: Only Luka's personal GitHub (`kljajic-luka`) and personal AI accounts; never HireAI company logins, NebCore, NebGuard, or any work setup.

## Decisions

### 1. OS-Portable Hosting & Tailscale HTTPS
- Run locally on Luka's personal always-on Windows/WSL2 PC today (systemd enabled, `.wslconfig` `vmIdleTimeout=-1`, Windows sleep disabled) and keep the stack 100% OS-portable so it can move cleanly to macOS (`launchd`) when the Mac Mini arrives.
- Expose the hub strictly via `tailscale serve` forwarding HTTPS (`https://<host>.<tailnet>.ts.net`) to `http://127.0.0.1:<PORT>`, enabling full iOS Safari PWA and Service Worker support without self-signed cert issues.

### 2. Auth & Strict Personal-Only Isolation
- Authenticate incoming requests via the verified `Tailscale-User-Login` identity header injected by `tailscale serve` (keeping `HUB_TOKEN` only as an optional fallback for non-Tailscale local dev; no bearer token pasted into iOS Safari `localStorage`).
- Enforce strict personal-only boundaries: dedicated personal WSL2 distro/user (and later a dedicated personal macOS account), isolated `CLAUDE_CONFIG_DIR`, personal `.gitconfig` (`kljajic-luka`), strict environment variable scrubbing on spawned CLIs, and an explicit personal workspace directory allowlist.
- Operational guardrails: never push, create remotes, deploy, or spend money without explicit user confirmation.

### 3. Agents, Roles, $0 Extra Spend & ToS Compliance
- **$0/month extra API spend in v1**: Drive existing personal subscriptions through unmodified host CLIs only.
- **Claude Code (`claude` CLI, personal Claude Pro)**: Reserved for high-leverage UI/UX design, architecture, and brainstorming. Uses Luka's unmodified host `claude` login; never stores Claude.ai OAuth tokens.
- **Antigravity / Gemini (`agy` CLI, personal Google AI Pro)**: Primary engine for heavy coding and repo-wide implementation. **Single primary Google account only** — no automated or UI-driven multi-account quota-pooling/rotation (prohibited by Google APIs ToS 2(d) and `AGENTS.md` Rule 4). Future capacity expansion uses a single-account plan upgrade or an optional single paid `GEMINI_API_KEY` overflow (disabled by default). _Superseded by ADR 0013: up to three of Luka's Google AI Pro accounts, switched with one click._
- **Grok Bot (SuperGrok custom bots — multi-persona async bridge)**: Support multiple named company-role personas per project (e.g. `@grok-pm`, `@grok-ops`, `@grok-critic`) for project management and brainstorming. Lightweight async bridge: optional routine webhook trigger, 1-tap "Copy context-packed prompt" for the iOS Grok app, and a "Paste/Log reply" input returning answers directly into the active thread.
- **Personal MCP/CLI Tools**: Attach personal tools (e.g. Cloudflare CLI/MCP, personal GitHub `gh` CLI) to live Claude Code and Antigravity sessions so they can execute tasks planned with Grok personas.
- **Usage & Status Bar**: Persistent UI bar displaying active workspace, active agent, turn count, context size, and rate-limit/error signals parsed from CLI outputs, paired with 1-click **cross-agent handoff** (e.g. seamlessly handing off to Claude or Grok if an agent hits a limit).
- **Future Seam**: Keep `AgentAdapter` clean for `codex` CLI and optional API adapters in v2.

### 4. Two-Layer Shared Base & Hybrid Persistence
- Decouple the shared knowledge base from `luka-ai-hub`'s own source repository:
  - **Layer 1 — Global Personal Brain**: Dedicated private Git repo on `kljajic-luka` (e.g. `luka-brain`) storing personal profile/rules, cross-project ideas (`ideas/`), global ADRs (`adr/`), and reusable Grok/company persona definitions (`personas/`).
  - **Layer 2 — Per-Project Context**: Each registered personal coding repo holds its own `AGENTS.md`, `STATE.md`, `docs/adr/`, and `docs/ideas/`.
- **Hybrid Persistence**: Auto-save all raw multi-agent chat threads, turns, handoffs, and usage metrics to **local SQLite**. Provide 1-tap agent-assisted **"Capture Idea / ADR"** and **"Update STATE"** actions that write clean, distilled Markdown to the Global Brain or active project repo.
- **Notion**: Deferred to v2 behind the existing `ContextStore` interface (official Notion MCP `https://mcp.notion.com/mcp`).

### 5. Workspace Switcher, Unified Threads, Routing, Handoffs & Mobile Coding Safety
- **Workspace Switcher**: Switch cleanly between `Global Brain` (chat/ideas, no code repo) or any registered personal repo under the allowlist. Runs CLIs in that repo's `cwd` with a size-capped merged context bundle (Global Brain + Active Project).
- **Unified Threads & Predictable Routing**: Replace silent keyword auto-routing with workspace default agents (e.g. Antigravity for coding repos, Claude for UI/brainstorming) plus explicit agent pill / `@agent` / `@grok-<persona>` switching and an optional non-intrusive "suggest agent" hint.
- **Seamless In-Thread Handoffs**: One-tap "Hand off to..." on any message or `@mention` mid-thread passes a curated summary + shared context; plus optional saved 2-step chains (e.g. Brainstorm -> Plan -> Code) that pause for user review between steps.
- **Ask/Plan vs Edit Toggle + Git Diff Viewer**: Composer mode toggle (`Ask/Plan` read-only vs `Edit`) paired with a built-in Git Status & Diff viewer to inspect hunks, discard changes, or make local commits from iPad/iPhone (push excluded or strictly gated).

### 6. Evolve `luka-ai-hub` Monorepo (vs LiteLLM / CloudCLI)
- Keep and evolve the `luka-ai-hub` TypeScript monorepo (`packages/core` adapter, store, and orchestrator seams).
- Upgrade `apps/server` from raw `node:http` to **Hono (`@hono/node-server`) + Node 22 built-in `node:sqlite` (`DatabaseSync`)** for clean routing, SSE streaming, and zero-native-build portable SQLite storage across WSL2 and the Apple Silicon Mac Mini.
- Upgrade `apps/web` to a **mobile-first React + Tailwind CSS PWA** optimized for iPad/iPhone Safari.
- **Why not LiteLLM**: LiteLLM is an API-key proxy for raw models and does not orchestrate local subscription CLIs (`claude`, `agy`) under a `$0` extra spend ceiling.
- **Why not CloudCLI / claudecodeui**: AGPL copyleft obligations and Claude-only coupling would require heavy surgery to support Antigravity, multi-persona Grok async workflows, and the two-layer shared brain.

### 7. Settled Setup Defaults (v1 Kickoff)
- **Default Paths (overridable via `.env`)**: `BRAIN_DIR=~/luka-brain` for the Global Personal Brain repo, `PROJECTS_ROOT=~/projects` for personal coding repos, and `HUB_DB_PATH=.hub/hub.sqlite` for local SQLite storage.
- **Starter Grok Personas**: Seed `@grok-pm` (Product Manager), `@grok-critic` (Strategist/Critic), and `@grok-ops` (Ops/Infra) as the default company-role personas.
- **Personal Host Tools**: Wire/verify personal `gh` CLI (authenticated strictly as `kljajic-luka`) and personal Cloudflare (`wrangler` / MCP) alongside `claude` and `agy`.

## Consequences

- Clean separation between the hub application (`luka-ai-hub`), the global personal brain repo, and individual coding repositories.
- Portable Node + SQLite + Tailscale Serve stack works on always-on WSL2 today (with `.wslconfig` keepalive settings) and transfers directly to macOS `launchd` on the Mac Mini.
- Single-account `agy` CLI adherence avoids Google ToS risks while live usage/rate-limit telemetry + 1-click cross-agent handoff keeps work moving smoothly when limits are reached.
- Local SQLite stores noisy chat history and telemetry without polluting Git-synced Markdown ADRs, ideas, and `STATE.md`.
