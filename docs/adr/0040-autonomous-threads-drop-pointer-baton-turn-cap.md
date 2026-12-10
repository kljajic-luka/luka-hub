# ADR 0040 — Autonomous Threads Phase 1: Drop Pointer, Baton Protocol, and 8-Turn Cap

- Date: 2026-12-10
- Status: Accepted
- Deciders: Luka (2 interactive answers), Antigravity

## Context

Luka's live thread test with `@grok-pm` surfaced two issues blocking autonomous multi-agent conversations between Luka, the coding session agent (Claude Code or Antigravity), and Grok personas (`@grok-pm`, `@grok-critic`, `@grok-ops`) via Cursor Cloud Automation + `kljajic-luka/hub-drop`:

1. **Webhook truncation & context duplication:** The Grok Bot webhook body was getting truncated around 8–9 KB while still inside the Global Profile/Rules context blob, and `context` was sent both at the top level and embedded inside `packedPrompt`. As a result, `requests/<id>.md` did not exist and Grok personas never saw the thread transcript.
2. **No autonomous turn-passing or safe budget:** Previously, persona replies never triggered another agent, and `MAX_BOT_TURNS_PER_USER_MESSAGE` was hard-capped at `2` with no structured baton protocol or per-thread autonomous turn budget.

## Decisions

1. **Ship Drop Pointer + Baton + Turn Cap first for autonomous threads.**
   - **`requests/<id>.md` drop pointer:** When `HUB_DROP_REPO` and `HUB_DROP_GITHUB_TOKEN` (with Contents read+write) are configured, `GrokBotAdapter` writes the full request markdown—frontmatter, prompt, persona instructions, chronological thread transcript, shared hub context (included once), and reply/baton protocol—to `requests/<id>.md` in `hub-drop` before firing the webhook.
   - **Slim, routing-first webhook (`transcript_mode: "drop_pointer"`):** The webhook JSON sends routing IDs (`id`, `request_id`, `threadId`, `thread_id`, `transcript_mode`, `request_path`, `drop_path`, `resultPath`, `drop_repo`), slim `persona` metadata, `baton` budget info, and a clipped prompt preview (`<= 1500` chars), omitting `packedPrompt` and `context` so the payload stays compact and never truncates routing fields.
   - **Graceful `inline` fallback:** If `HUB_DROP_REPO` / write access is unavailable or a `PUT` fails, the adapter falls back to `transcript_mode: "inline"` with routing fields first and no duplicate top-level `context`.
   - **Baton protocol (`replies/<id>.md` frontmatter + `hub-baton`):**
     - Grok personas pass the baton via YAML frontmatter in `replies/<id>.md`: `next: session | grok-pm | grok-critic | grok-ops | luka | none`, optional `turns_left`, and optional `handoff_note` (or a fenced ```` ```hub-baton ```` JSON block).
     - Coding agents (`claude` / `antigravity`) pass the baton via a fenced ```` ```hub-baton ```` JSON block (`{ "next": "...", "turns_left": N, "note": "..." }`) when a thread has autonomous baton context active.
   - **Safety gates:**
     - **Default to Luka on omission:** If a reply has no baton directive, `turns_left === 0`, `next: luka`, or `next: none`, the loop pauses and hands back to Luka.
     - **`hub-questions` overrides baton:** Any reply containing clickable `hub-questions` for Luka immediately pauses the autonomous loop and hands back to Luka.
     - **Self-loop blocked:** A speaker cannot pass the baton to itself (`targetSpeaker === currentSpeaker` hands back to Luka). Manual `POST /api/handoff` persona-to-persona chaining remains blocked (`409`).
     - **1-tap Stop & live controls:** The UI exposes a compact `BatonStrip` above the composer with live turn count, holder, budget presets, **Check now**, and 1-tap **Stop** (`POST /api/threads/:id/baton/stop`).

2. **Default autonomous turn budget: 8 turns per Luka message.**
   - Configurable globally via `HUB_AUTONOMOUS_TURN_BUDGET` (default `8`, clamped `1..20`) and per thread (`PATCH /api/threads/:id/baton`).
   - Enforced authoritatively in SQLite (`thread_baton` table via atomic `consumeThreadBatonTurn` transactions). Reaching the budget stops autonomous dispatch (`budget_exhausted`), appends a system notice message, and notifies Luka. Sending a new user message resets `turns_used` and starts a fresh budget.

3. **Quiet iPhone notifications during autonomous loops.**
   - Intermediate agent-to-agent hops suppress `Done` pushes so Luka's phone is not spammed mid-loop. Push notifications fire only when the baton hands back to Luka (`Needs you` / `Done`), hits the turn budget, errors, or hits a quota wall.

## Consequences

- `HUB_DROP_GITHUB_TOKEN` should have Contents **read & write** on `kljajic-luka/hub-drop` so the server can write `requests/<id>.md` (read-only tokens automatically fall back to `inline` mode with a warning log).
- `@luka-ai-hub/core` defines `GrokTranscriptMode`, `GrokBatonContext`, `GrokDropRequestWriter`, and `formatGrokDropRequestMarkdown`.
- `MAX_BOT_TURNS_PER_USER_MESSAGE` updates from `2` to `8` (and `/api/handoff` + `/api/agents/grok/pack` respect per-thread `turnBudget`).
