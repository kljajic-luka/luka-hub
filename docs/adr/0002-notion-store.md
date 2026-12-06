# 0002. NotionStore Stub & Notion MCP Seam

Date: 2026-12-06

## Context

Luka may later want shared ideas or session summaries synced to Notion instead of (or alongside) local Markdown files in the git repository.

## Decision

Keep `RepoHubStore` as the active default `ContextStore`, and implement `NotionStore` as a strict stub throwing `NotImplementedError` that references the official Notion MCP endpoint:

- `https://mcp.notion.com/mcp`

When Notion sync is desired, an adapter or MCP client bridge can implement `ContextStore` against the official Notion MCP server without changing the router, orchestrator, or HTTP API.

## Consequences

- Zero Notion SDK or OAuth complexity in the initial scaffold.
- Clear extension boundary if Notion becomes the primary workspace later.
