# luka-ai-hub

Personal unified AI hub (PWA + Node server) for **Luka** to chat, code, route, and hand off tasks across **Claude Code**, **Antigravity**, and **Grok** from iPad, iPhone, or WSL2 while sharing one repo-backed context base.

## Quick Start

```bash
cp .env.example .env
npm install
npm run build
npm run dev:server
```

Open `http://127.0.0.1:3001` in your browser (or run `npm run dev:web` on `http://127.0.0.1:5173` during frontend development).

## Agents: Real vs Stubbed

| Agent | ID | Status | How it connects & limits |
| --- | --- | --- | --- |
| **Claude Code** | `claude` | **REAL** | Spawns the unmodified `claude` CLI (`claude -p ... --output-format stream-json --verbose`) using Luka's host sign-in OR `PERSONAL_ANTHROPIC_API_KEY` mapped to `ANTHROPIC_API_KEY` (with all other `ANTHROPIC_*` / `CLAUDE_*` env vars scrubbed). **Never** uses the HireAI company Claude login, and **never** implements Claude.ai OAuth or stores subscription tokens in the hub (prohibited by Anthropic policy). |
| **Antigravity** | `antigravity` | **REAL** | Spawns `agy` CLI (`--model gemini-4-hydrogen-high --mode accept-edits --output-format stream-json\|json`, `--conversation` for follow-ups) using Luka's Google login or a single paid `GEMINI_API_KEY`. No multi-account key rotation (Google APIs ToS 2(d)). |
| **Grok Bot** | `grok` | **STUB (`async-webhook`)** | Custom Grok Bots are **not** exposed by `api.x.ai`. Triggers `GROK_BOT_WEBHOOK_URL` (with optional `GROK_BOT_WEBHOOK_SECRET` header) passing `resultPath` (`.hub/inbox/grok-<id>.md`), or falls back to writing `.hub/outbox/grok-<id>.md`. Submit replies via `POST /api/agents/grok/reply` or the UI reply box. |
| **Grok Model** | `grok-model` | **Optional (`responses-api`)** | Calls `https://api.x.ai/v1/responses` with bearer `XAI_API_KEY` (prepaid credits, billed separately from SuperGrok). Disabled unless `XAI_API_KEY` is set. |

## Routing & Handoff / Chaining

- **Auto Router**: Scores prompts by keywords (`code`/`refactor`/`test` -> `claude`, `scan`/`entire repo`/`long context` -> `antigravity`, `research`/`summarize`/`ideas` -> `grok`) and falls back to available agents.
- **Explicit Override**: Mention `@claude`, `@antigravity` (`@agy`), `@grok`, or `@grok-model` anywhere in a prompt.
- **Handoff & Plans**: Any assistant response in the UI has a **Handoff** button (`POST /api/handoff`), implemented as a one-step `Plan` in the `Orchestrator` (`POST /api/plan` supports multi-step chains with `{{prev}}` and `{{context}}`).

## Shared Base (`ContextStore`)

All agent calls receive a size-capped context bundle (`buildContextBundle`) built from:
- `AGENTS.md`: Shared rules for all agents (`CLAUDE.md` starts with `@AGENTS.md`).
- `STATE.md`: Current session state (`Done`, `In flight`, `Next`, `Open questions`), rewritten by `endSession` / `POST /api/context/state`.
- `docs/ideas/YYYY-MM-DD-slug.md`: Idea log via `POST /api/context/ideas`.
- `docs/adr/NNNN-slug.md`: Auto-numbered Architecture Decision Records via `POST /api/context/adr`.
- `NotionStore` is a stub throwing `NotImplementedError` with a pointer to the official Notion MCP (`https://mcp.notion.com/mcp`). See [ADR-0002](docs/adr/0002-notion-store.md).

## iPad / iPhone Access & Security

- **Single-user by design**: Binds `127.0.0.1` by default with no multi-user auth.
- To use from iPad/iPhone over Tailscale or LAN:
  1. Set a strong `HUB_TOKEN` in `.env`.
  2. Set `HOST` to your Tailscale IP (not `0.0.0.0` unless firewalled).
  3. Open the URL in Safari, tap **Share -> Add to Home Screen** to install the PWA, and paste `HUB_TOKEN` under **Shared Base -> SETTINGS**.

## Alternatives Considered

- **LiteLLM (MIT)**: Great open-source gateway for calling raw model APIs uniformly, though it does not wrap local agentic CLIs (`claude`, `agy`) or repo-backed handoff state.
- **CloudCLI / claudecodeui (AGPL)**: A dedicated web/mobile UI for Claude Code that could be used instead of building from scratch if Claude Code alone were sufficient; not selected because this hub routes across multiple agents (`claude`, `antigravity`, `grok`) with a shared repository base and avoids AGPL obligations.

See [ADR-0001](docs/adr/0001-architecture.md) for the full architectural record.
