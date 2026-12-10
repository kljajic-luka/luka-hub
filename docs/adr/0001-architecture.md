# 0001. Luka AI Hub Architecture

Date: 2026-12-06

## Context

Luka uses multiple AI assistants (`Claude Code`, `Antigravity`, and `Grok Bot`) across iPad, iPhone, and WSL2. Context gets fragmented across separate apps and sessions, making it hard to hand off work or maintain shared project state.

## Decision

1. **Monorepo Stack**: TypeScript npm workspaces (`packages/core`, `apps/server`, `apps/web`) targeting Node >= 20 with minimal dependencies.
2. **PWA + Node HTTP/SSE Server**:
   - `apps/server` uses Node's built-in `node:http` for REST + SSE endpoints and serves the built `apps/web` Vite React PWA.
   - Single-user security model: binds `127.0.0.1` by default, with optional `HUB_TOKEN` bearer authentication for Tailscale/LAN access.
3. **Adapter Seam (`AgentAdapter`)**:
   - **Claude Code (`claude`, REAL)**: Drives the unmodified `claude` CLI (`claude -p <prompt> --output-format stream-json --verbose`) after Luka signs in himself on the host, or uses `PERSONAL_ANTHROPIC_API_KEY` mapped to `ANTHROPIC_API_KEY` with all other `ANTHROPIC_*` / `CLAUDE_*` env vars scrubbed. **Never** uses the HireAI company Claude login, and **never** implements Claude.ai OAuth or stores subscription tokens in the hub (forbidden by Anthropic policy).
   - **Antigravity (`antigravity`, REAL)**: Drives `agy` CLI (`--model gemini-4-hydrogen-high --mode accept-edits --output-format stream-json|json`, `--conversation` for follow-ups) using Luka's Google login or a single paid `GEMINI_API_KEY`. Multi-account key rotation is explicitly prohibited (Google APIs ToS 2(d)).
   - **Grok Bot (`grok`, STUB / async-webhook)**: Custom Grok Bots are not exposed via `api.x.ai`. Implemented as an honest async-webhook trigger (`GROK_BOT_WEBHOOK_URL` + optional `GROK_BOT_WEBHOOK_SECRET`, plus `GROK_BOT_WEBHOOK_AUTH_HEADER=hmac_t_v1` to send `X-Hub-Webhook-Signature: t=<unix>,v1=<hex HMAC-SHA256>` without sending the secret itself, retaining `x-webhook-secret` fallback when unset) passing `resultPath: replies/<id>.md` and `threadId`, paired with conditional GitHub drop-box polling (`HUB_DROP_REPO` / `HUB_DROP_GITHUB_TOKEN` via `ETag` / `If-None-Match` and SQLite `grok_drop_consumed`) alongside `.hub/inbox/grok-<id>.md`, `.hub/outbox/grok-<id>.md`, and `POST /api/agents/grok/reply`.
   - **Grok Model (`grok-model`, optional)**: Separate adapter for raw Grok calls via `https://api.x.ai/v1/responses` using `XAI_API_KEY` (prepaid credits, billed separately from SuperGrok); disabled unless set.
4. **Repo-as-Hub Default (`RepoHubStore`)**:
   - Uses `AGENTS.md`, `CLAUDE.md` (starting with `@AGENTS.md`), `STATE.md`, `docs/ideas/`, and `docs/adr/` as the shared context store.
   - `NotionStore` is stubbed behind `ContextStore` and points to the official Notion MCP (`https://mcp.notion.com/mcp`).

## Alternatives Considered

- **LiteLLM (MIT)**: Useful as a unified proxy for raw LLM API calls, but does not orchestrate agentic coding CLIs (`claude`, `agy`) or manage repo-backed `STATE.md`/ADR context bundles. Could be added later as an adapter if needed.
- **CloudCLI / claudecodeui (AGPL)**: Provides a full web/mobile UI specifically for Claude Code, which could serve as a ready-made base if only Claude Code were needed. Not chosen as the core because Luka needs multi-agent routing, handoffs across Claude/Antigravity/Grok, a shared repo context store, and a permissive personal codebase without AGPL copyleft constraints.

## Consequences

- Minimal dependencies and straightforward local debugging on WSL2.
- All three primary workflows (coding CLI, long-context repo CLI, async research/ideas) share one context bundle and handoff loop.
- Grok Bot remains asynchronous until xAI exposes a programmatic custom-bot API.
