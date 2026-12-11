# 0051. Unified workspace, run 1: Codex next, thin adapters, a guarded Claude adapter, one compiled brain

- Date: 2026-12-11
- Status: Accepted. Nothing built yet
- Deciders: Luka (5 Adopt / Park / Reject answers), Claude Code
- Builds on: ADR 0050 (one product over every AI subscription), ADR 0042 (second brain), ADR 0036 (switching inside a thread), ADR 0008 (usage bars)
- Report: [docs/research/2026-12-11-strategy-unified-ai-workspace/](../research/2026-12-11-strategy-unified-ai-workspace/ledger.md) (rows A01–A05)

## Context

Run 1 of ADR 0050's two research runs (engineering, Max depth) landed on 2026-12-11. It mostly confirms the hub's shape: thin adapters per vendor under a thread and a Markdown-in-git brain the hub owns, no agent framework, vector database or trained router. It sets an order for new engines and names two risks to act on now. It quotes vendor plans and terms in places; those are run 2's subject and are checked there before code depends on them.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Next engine (A01) | **OpenAI Codex, driven through `codex app-server`** (JSON-RPC 2.0 over stdio: threads, turns, items, resume, fork, steering mid-turn), with usage read from Codex's local JSONL logs. No code before run 2 quotes OpenAI's clause on local apps using a ChatGPT sign-in. Reverses ADR 0014 decision 7 (ledger S24, reopened by ADR 0050). |
| 2 | Grok Build CLI (A02) | **Parked.** Reopen when the Codex adapter is live and run 2 clears Grok's terms. It needs a paid X subscription, against the $0 rule. The Grok Bot stays for research and other async jobs. |
| 3 | Adapter shape (A03) | **Thin per-vendor adapters, shaped around one internal Thread / Turn / Item model.** ACP doesn't replace them: v2 is in preview and lacks controls the hub uses (system-prompt files, fork, quota). The Codex adapter is the first one built against the shared shape; Claude and Antigravity follow when touched. |
| 4 | Claude Code guard (A04) | **Stay non-bare and guard it.** `--bare` skips the personal sign-in and the hooks, and the report says Anthropic plans to make it the `-p` default. So: a startup check that alarms if `--bare` becomes the default; inspect the repo's `.claude/settings.json` hooks and `.mcp.json` servers before a turn starts; `--permission-mode dontAsk`; `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` once the compiled brain replaces Claude's private memory (as ADR 0042 decision 11 already planned). |
| 5 | Brain compile (A05) | **One brain in Markdown in git, compiled deterministically into each engine's own files** (`CLAUDE.md` and `--append-system-prompt-file` for Claude; `AGENTS.md` and `.agents/skills/` for Codex and Antigravity) **plus a derived SQLite FTS5 index.** Vector databases and knowledge graphs stay rejected. This is ADR 0042's design with Codex added as a target; the second brain's Slice 1 no longer waits for research. |

## Consequences

- Order of work: the Claude guard (small, protects what runs today), then the second brain Slice 1 with the compile step, then the Codex adapter once run 2 confirms the terms.
- Report rows outside the top five (cross-vendor review of specs, effort escalation, quota harvesting, per-engine Tidy up dialects, skills under `.agents/skills/`) stay `open` in the ledger until Luka decides them.
- Run 2 (market and terms) is sharpened with these routes: it checks the terms of exactly the interfaces chosen here.
