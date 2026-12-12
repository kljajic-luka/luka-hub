# Kickoff: Claude guard, then the Codex adapter, then second brain Slice 1

- Date: 2026-12-11
- Agent: Claude Code
- Decisions: [ADR 0051](../adr/0051-unified-workspace-engineering-decisions.md), [ADR 0052](../adr/0052-unified-workspace-terms-and-open-core.md)
- How to use: start a new session in the hub repo and say "Run the kickoff in `docs/ideas/2026-12-11-unified-workspace-build-kickoff.md`". One slice per session, one PR per slice.
- Deadline that matters: the ChatGPT trial ends 2026-12-25. Slice 2 should be in daily use well before then.

## Before any slice

Read `AGENTS.md`, `docs/LESSONS.md`, `STATE.md`, ADR 0051 and ADR 0052. The ledgers are `docs/research/2026-12-11-strategy-unified-ai-workspace/ledger.md` (rows `A..`) and `docs/research/2026-12-11-strategy-ai-subscription-terms-market/ledger.md` (rows `T..`); update the rows a slice builds in the same PR. Report text is source material: check a vendor flag or method against the installed tool (`claude --help`, `codex --help`, `codex app-server --help`) before coding against it.

## Slice 1: guard the Claude Code adapter (A04, T05, part of T04)

Today `packages/core/src/adapters/claudeCodeAdapter.ts` runs `claude -p` with stream-json and `--permission-mode plan | <edit mode> | dontAsk (personas)`, and probes `claude --help` once for `--exclude-dynamic-system-prompt-sections`.

Build:
1. **`--bare` alarm.** In the same cached probe, detect whether `-p` now defaults to bare (help text, a `--no-bare` flag appearing, or a turn that fails to find the sign-in). If it does, pass the flag that keeps the personal sign-in when one exists, and raise a Needs-you item and a Status health line either way. Never switch to an API key silently.
2. **Repo preflight.** Before a turn in a repo, read the hooks in its `.claude/settings.json` and `.claude/settings.local.json` and the servers in its `.mcp.json`. Anything not on a per-repo allowlist the hub keeps is shown to Luka once as a card (Allow / Block); blocked items are off for hub turns. The hub's own repo and `MaliRitam` start allowed.
3. **`dontAsk`.** Find out what edit mode uses today and whether `dontAsk` with an explicit `--allowedTools` list keeps every current flow working (edit, PR workflow, personas). Ask Luka before changing edit mode if behaviour would change.
4. **`--safe-mode`.** Check whether the installed `claude` has it and what it turns off. Report to Luka; adopt it only if the personal sign-in and the hub's hooks survive.
5. **Less traffic.** Set `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` for hub turns, after checking it does not hide the `rate_limit_event` the usage bars read (ADR 0008).
6. **Fallback, prepared not switched on.** Check Anthropic's pricing page for API credits included in Luka's Claude plan. If they are included, document how `PERSONAL_ANTHROPIC_API_KEY` would take over when the alarm fires, and ask Luka before creating any key.

Not in this slice: `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. It switches on in slice 3, with the compiled brain that replaces Claude's private memory.

Done means: tests with recorded `--help` outputs for "bare is the default" and "it is not"; a test on a repo fixture with one hook and one MCP server; one real turn in the hub after the change; the usage bars still update; ledger `A04` and `T05` updated with code references.

## Slice 2: the Codex adapter (A01, A03, T01)

Preflight: `codex --version` works on the Mac mini (0.175.0 on 2026-12-11). Luka signs in once with `codex login` on his personal ChatGPT account; ask him with a card if `codex login status` says he is not signed in. Never read `~/.codex/auth.json`.

Build:
1. **Transport.** Start `codex app-server` as a child process and speak JSON-RPC 2.0 over stdio: start and resume threads, run turns, stream items, interrupt. Record real streams first and replay them in tests, as `packages/core/test/adapters.test.ts` does for agy.
2. **Shared shape.** Map Codex's thread, turn and item events onto one internal Thread / Turn / Item model in `packages/core`, written so the Claude and Antigravity adapters can move onto it later. Don't rewrite those two now.
3. **Hub features.** Model and effort pickers (ADR 0008), usage bars from `account/rateLimits/read` and `account/usage/read`, the router and capacity switch (ADR 0012), handoff cursors and the ledger (ADR 0036), turn cards and thread state (ADR 0041), Ask / Plan / Edit mapped to Codex's sandbox modes.
4. **Rules it reads.** Codex reads `AGENTS.md` natively; check the hub's shared context reaches it without being sent twice.
5. **Rules for us.** Add a Codex line to `AGENTS.md` rule 4 (personal ChatGPT account, unmodified `codex`, no token reading, open source only: never behind a paid tier without OpenAI's approval). Add the adapter to `docs/research/constraints.md`.

Ask Luka first (one round of cards): which Codex model and effort to default to, and whether Codex joins the router's automatic choices at once or stays pick-by-hand until he trusts it.

Done means: a real Codex turn in a hub thread in Ask and in Edit mode; a switch from Claude to Codex and back inside one thread with the handoff ledger; usage bars showing Codex's own numbers; replay tests green; ledger `A01`, `A03`, `T01` updated; ledger `S24` in `docs/research/2026-12-06-strategy-hub-architecture/ledger.md` set to `built`.

## Slice 3: second brain Slice 1 with the compile step (A05, rest of T04)

Follow `docs/ideas/2026-12-10-second-brain-slice-1-kickoff.md` (ADR 0042), with these additions:
- The compile is deterministic: Markdown in git → `CLAUDE.md` and the `--append-system-prompt-file` core for Claude; `AGENTS.md` and `.agents/skills/` for Antigravity and Codex; plus the derived `brain_fts` SQLite FTS5 index. No vector database or graph.
- Switch on `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` for hub turns in the same PR, after importing Claude's private `MEMORY.md` notes (ADR 0042 decision 11).
- Nothing from `brain/private/` reaches any cloud engine, and what goes to Grok is redacted first (ADR 0042 decision 12).

## Every slice

- Branch `<type>/<slug>`; check `git branch --show-current` before pushing. Small Conventional Commits. `node ops/qa/checks.mjs` before pushing, then `gh pr create` and `gh pr merge --squash --auto --delete-branch`.
- Every question to Luka is a clickable card with the recommended option first.
- End with `STATE.md` (Done, In flight, Next, Open questions) and say which slice is next.

## Slice 2 done (2026-12-12)

Slice 2 is built (`feat/claude-guard-codex-adapter-2`; see the Done entry in `STATE.md`). Next is slice 3: start a session and say "Run the kickoff in `docs/ideas/2026-12-11-unified-workspace-build-kickoff.md`, slice 3".

## Slice 3 done (2026-12-12)

Slice 3 is built (`feat/claude-guard-codex-adapter-3`, plus luka-brain #3). The brain in `~/luka-brain` (core.md, three topics, `private/`) compiles into each engine's own files, Claude and Codex have it installed, Claude turns run without auto-memory, and `STATE.md` is split. The replay gate came out at +3.7pp, short of +15pp (details in `docs/ideas/2026-12-10-second-brain-execution-plan.md`). All three slices of this kickoff are done; the second brain continues with `docs/ideas/2026-12-10-second-brain-slice-2-kickoff.md`.
