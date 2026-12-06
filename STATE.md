# State

Updated: 2026-12-06T12:00:00.000Z

## Done
- Scaffolded `luka-ai-hub` TypeScript monorepo (`packages/core`, `apps/server`, `apps/web`)
- Implemented `ClaudeCodeAdapter`, `AntigravityAdapter`, `GrokBotAdapter`, and optional `GrokModelAdapter`
- Implemented keyword/@mention Router, sequential Orchestrator, and `RepoHubStore`

## In flight
- Local verification on host CLIs (`claude`, `agy`) and optional Grok Bot routine webhook

## Next
- Configure `.env` from `.env.example` for local use
- Test iPad Safari PWA install over Tailscale with `HUB_TOKEN` set

## Open questions
- Whether to connect Notion later via the official Notion MCP (`https://mcp.notion.com/mcp`)
