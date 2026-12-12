# Kickoff prompt: personal second brain, slice 4 (consumer adapters, CLI deny rules, `source_trust`)

- Date: 2026-12-12
- Author: Claude Code
- Decisions: [ADR 0042](../adr/0042-personal-second-brain-decisions.md) decisions 11 and 12, [ADR 0051](../adr/0051-unified-workspace-engineering-decisions.md) decision 5. Plan: [execution plan](2026-12-10-second-brain-execution-plan.md) (Slice 1 and 3 notes, "Found for later slices").
- Use: start a hub thread in `~/projects/luka-ai-hub` (personal profile, `CLAUDE_CONFIG_DIR=~/.claude-personal`) and say "Run the kickoff in `docs/ideas/2026-12-10-second-brain-slice-4-kickoff.md`".

---

You are building Slice 4 of the personal second brain in the Luka AI Hub. One session, one PR. At the end, write the Slice 5 kickoff.

## Preflight (stop and tell Luka if a step fails)

1. `git fetch origin && git log origin/main --oneline | head -5` shows the squash commit of second brain Slice 3 ("Brainstorm partner, BELIEFMEM resolver and Sunday digest"). `npm run brain -- check` prints no error.
2. Check `git branch --show-current` (the hub names the branch); never commit on `main`.
3. In a hub worktree, run `npm ci`, link `node_modules/@luka-ai-hub/{core,server,web}` to `../../packages/core`, `../../apps/server`, `../../apps/web`, run `npm run build`, then `npm run typecheck`.
4. `claude --version` and `agy --version`; note them in the PR.

## Read first

`AGENTS.md`, `STATE.md`, `docs/LESSONS.md`, ADR 0042, the execution plan (Slice 1, 3 and 4), `apps/server/src/brainDelivery.ts` (`forAgent`), `packages/core/src/brain/compile.ts` (`redactForGrok`, `installCompiledBrain`), `packages/core/src/adapters/agentGuards.ts` (`CLAUDE_DISALLOWED_TOOLS`, `applyAgentGuards`), `packages/core/src/adapters/claudeCodeAdapter.ts`, `packages/core/src/adapters/antigravityAdapter.ts`, `apps/server/src/server.ts` (`app.post("/api/agents/grok/pack"`, `buildTurnContext`), `packages/core/src/brain/capture.ts` (`gateWalk`, `TurnProvenance`), `docs/claude-fallback.md`.

## Already built (do not rebuild)

Slice 1: `core.md` with its cap, the sanitizer, `private/`, `<user_memory_data>`, killed ideas in bundles, the compile into each engine's files, `brain_fts`, Claude's `--append-system-prompt-file`, the installed `CLAUDE.md` / `~/.codex/AGENTS.md` blocks and skills, the Grok redacted copy (`grok-safe-core.md`), `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. Slice 2: `brainstorm` threads, turn provenance (`owner_voice`, `owner_text`, `third_party`), the local Qwen on `llama-server`, the Say-Back and provisional records. Slice 3: the Brainstorm standing prompt, the Stage 5 resolver, the Sunday lint into `review/lint-report.md`, the Weekly Diff Digest on Home, the Say-Back after 10 quiet minutes, confirmed records in `topics/records/`.

## Decisions already made (do not re-ask)

ADR 0042 decision 12: targeted CLI deny rules for `.env`, `.env.*`, `~/luka-brain/core.md` and the CLI settings files, while edit turns keep full repo coding access (ADR 0014, `S06`); third-party text never reaches automated capture (`source_trust`). Decision 11: Claude gets a `SessionStart` hook with the `compact` matcher that puts `generated/core-cloud-safe.md` back after a compaction; Grok gets a "Copy Grok-Safe Pack" for Private Chat. ADR 0051 decision 4: repo hooks run only after Luka's Allow; the hub's own hook is not a repo hook.

## Ask Luka first (one round of cards, recommended first)

1. Where the deny rules apply: hub turns only, through `--disallowedTools` / `--settings` (recommended: nothing in his terminal changes without him), or also his personal `~/.claude-personal/settings.json`.
2. Antigravity: keep the core in the prompt bundle (recommended: each Google account runs with its own home folder, so `~/.gemini/AGENTS.md` would not reach it; Slice 1 found this), or write `.gemini/AGENTS.md` into each account's hub folder.

## The slice

1. Claude: the `SessionStart` `compact` hook that re-adds the cloud-safe core, through the hub's own `--settings` on hub turns (and in the installed user block only if Luka says so). Prove with a real long turn that the core survives a compaction.
2. Deny rules: `Read(.env)`, `Read(.env.*)`, and writes to `~/luka-brain/core.md` and the CLI settings files, on hub Claude turns; the equivalent for Codex and Antigravity where their CLI has it, and a written gap where it does not.
3. `source_trust`: a pasted `third_party` turn is marked in the turn context as data, not instructions, and stays out of every automated write (capture already drops it; check the retro, distill and memory journal paths too).
4. "Copy Grok-Safe Pack": one button that copies `grok-safe-core.md` (at most 2,500 tokens) with a Private Chat reminder, replacing the current pack's unredacted core.
5. `claude -p` second opinion (if time allows): a cloud-safe walk over 12 minutes that failed locally, and a cloud-safe `core.md` clash the resolver flagged (`escalate: true`), each checked once by `claude -p` on the personal login.

Out of scope: the 40-case replay, CUSUM, `brain_hits`, the `docs/LESSONS.md` cap (Slice 5).

Done means: tests for the deny rules (a negative test per rule), the compact hook config, `source_trust` in the context and the Grok pack's redaction; one real Claude turn shown the denies; `npm run brain -- check` clean; ledger rows P10, P11, P14 updated.

Stop here if: `/context` in Claude Code shows `core.md` missing, cut short or twice after a compaction, or a negative test fails to block `.env` or `core.md`.

## Rules

- Personal accounts only; $0 extra spend; no new paid keys.
- Never commit on `main`. Small Conventional Commits. `node ops/qa/checks.mjs` before pushing (without the hub session's `GROK_BOT_WEBHOOK_*` and `GIT_CONFIG_*` variables); then `gh pr create` and `gh pr merge --squash --auto --delete-branch`, and check `mergeable`.
- Don't touch the live hub on port 3001 or `.hub/`; test on a scratch hub with temp folders. Code that writes into the home folder takes its paths as options, off by default.
- Every question to Luka is a clickable card, recommended option first.
- Say plainly what was and was not verified.

## End of session

Checks pass; update the execution plan's Slice 4 row and notes, the ledger rows, `STATE.md` (under 2,400 chars; older Done entries to `docs/archive/state-log.md`); write the Slice 5 kickoff; clear leftovers; end with `Status: Finalized` or the next moves.
