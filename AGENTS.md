# Shared Agent Rules (`AGENTS.md`)

This repository is the shared hub for Luka's personal AI agents (`Claude Code`, `Antigravity`, `Grok Bot`, and optional `Grok Model`).

## Core Conventions

1. **Shared State (`STATE.md`)**
   - `STATE.md` holds the live session handoff state in four sections: `Done`, `In flight`, `Next`, `Open questions`.
   - Update `STATE.md` at the end of a work session (via `endSession` or `POST /api/context/state`).
2. **Architecture Decision Records (`docs/adr/`)**
   - Record significant architectural decisions as sequentially numbered Markdown files (`docs/adr/NNNN-slug.md`).
3. **Ideas (`docs/ideas/`)**
   - Capture brainstorms, research notes, and proposals in `docs/ideas/YYYY-MM-DD-slug.md` with agent attribution.
4. **Account & Policy Boundaries**
   - **Claude Code**: Use Luka's personal Anthropic account only (unmodified host `claude` CLI login or `PERSONAL_ANTHROPIC_API_KEY`). **NEVER** use the HireAI company Claude login or store Claude.ai subscription OAuth tokens.
   - **Antigravity**: Use Luka's Google login in `agy` CLI or a single paid `GEMINI_API_KEY`. No multi-account key rotation (Google APIs ToS 2(d)).
   - **Grok Bot**: Custom Grok Bots have no public API; treat as async webhook + `.hub/outbox` / `.hub/inbox` file exchange.
5. **Brainstorming = interactive questions**
   - When Luka says "brainstorm", or whenever something is being decided, proposed or just thought through, ask him interactive multiple-choice questions (the question tool where the agent has one). Every question offers at least one recommended option, listed first and marked "(Recommended)".
   - Don't decide for him or write a long survey of options instead. Ask, then record the answers as a decision (`docs/adr/`) or an idea (`docs/ideas/`).
6. **Security**
   - Single-user hub bound to `127.0.0.1` by default. Set `HUB_TOKEN` before exposing over Tailscale or LAN.
   - Never commit `.env`, `.hub/`, or real API keys.
