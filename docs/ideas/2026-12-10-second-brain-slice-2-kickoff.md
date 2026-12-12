# Kickoff prompt: personal second brain, slice 2 (local capture, Say-Back, provisional records)

- Date: 2026-12-12
- Author: Claude Code
- Decisions: [ADR 0042](../adr/0042-personal-second-brain-decisions.md), [ADR 0051](../adr/0051-unified-workspace-engineering-decisions.md) decision 5. Plan: [execution plan](2026-12-10-second-brain-execution-plan.md).
- Use: start a hub thread in `~/projects/luka-ai-hub` (personal profile, `CLAUDE_CONFIG_DIR=~/.claude-personal`) and say "Run the kickoff in `docs/ideas/2026-12-10-second-brain-slice-2-kickoff.md`".
- Status: run on 2026-12-12 (`feat/second-brain-slice-2-capture`); the outcome is in the execution plan's Slice 2 notes.

---

You are building Slice 2 of the personal second brain in the Luka AI Hub. One session, one PR. At the end, write the Slice 3 kickoff.

## Preflight (stop and tell Luka if a step fails)

1. `git fetch origin && git log origin/main --oneline | head -5` shows the squash commit of kickoff slice 3 ("second brain Slice 1 with the compile step"). `ls ~/luka-brain/core.md ~/luka-brain/topics` works, and `npm run brain -- check` prints no error.
2. Check `git branch --show-current` (the hub names the branch); never commit on `main`.
3. In a hub worktree, link `node_modules/@luka-ai-hub/{core,server,web}` to `../../packages/core`, `../../apps/server`, `../../apps/web`, run `npm run build`, then `npm run typecheck`.
4. Check the runtime: `which llama-server mlx_lm.server` and the free memory on the Mac mini (16 GB, whisper-server also runs). Never Ollama (ADR 0024, M16).

## Read first

`AGENTS.md`, `STATE.md`, `docs/LESSONS.md`, ADR 0042, the execution plan (Slice 1 notes and "Found for later slices"), `packages/core/src/brain/` (`sanitize.ts`, `brainCore.ts`, `compile.ts`, `brainFts.ts`, `killedIdeas.ts`), `apps/server/src/brainDelivery.ts`, `apps/server/src/transcribe.ts` (`WhisperServerTranscriber`), `apps/server/src/voiceTidy.ts`, `apps/server/src/db.ts` (`ThreadKind`).

## Already built (do not rebuild)

`core.md` with its cap and loader, the sanitizer, the `private/` block, `<user_memory_data>`, killed ideas in the bundle, the compile into each engine's files, `brain_fts` (rebuilt on every compile; `npm run brain -- search`), the Grok redacted copy, the installed Claude and Codex blocks (refreshed by the live hub), `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, and the bounded `STATE.md` with `docs/archive/state-log.md`.

## Decisions already made (do not re-ask)

ADR 0042 decisions 8 and 9: 30-second End-of-Walk Say-Back; at most 3 `provisional` records per walk, auto-filed with a 21-day expiry, owner voice only, one-tap revert; `EXPLORING` only ever becomes an `open_question`; raw transcripts stay local; the local model runs through `llama-server` or `mlx-lm`, serialized after whisper, escalating only cloud-safe walks over 12 minutes to `claude -p`.

## Ask Luka first (one round of cards, recommended first)

1. Which local model and runtime, after measuring memory on the mini: Qwen3.5-9B 4-bit on `mlx-lm` (recommended if it fits beside whisper) or `llama-server`.
2. Where provisional records live: `~/luka-brain/topics/provisional/` excluded from the core (recommended) or a `provisional:` status inside existing topic files.

## The slice

1. A `"brainstorm"` thread kind and turn provenance (`owner_voice`, `owner_text`, `third_party`) in `db.ts`.
2. The local worker: gate and sanitize (Stage 0), chunk at about 2,500 tokens and tag `local_only` / `cloud_safe` (Stage 1), quote-grounded JSON extraction (85% substring match against owner turns, at most 5 candidates) (Stages 3 and 4).
3. The Say-Back card at the end of a brainstorm thread, and auto-filing of up to 3 provisional records with a 21-day expiry, each revertable with one tap (a git commit in `~/luka-brain`).
4. The compile and `brain_fts` pick up provisional records; the core never includes them.

Out of scope: the BELIEFMEM resolver, the Sunday digest and lint, the Brainstorm-mode standing prompt, the 40-case replay.

Done means: tests for the gate, chunking, quote grounding and expiry; one real walk note run through the local model with its candidates shown to Luka; `npm run brain -- check` clean; ledger rows P03, P04, P05 updated.

Stop here if: more than half of the candidates from the first 5 real walks are junk, or quotes fail verification.

## Rules

- Personal accounts only; $0 extra spend; no new paid keys.
- Never commit on `main`. Small Conventional Commits. `node ops/qa/checks.mjs` before pushing; then `gh pr create` and `gh pr merge --squash --auto --delete-branch`, and check `mergeable`.
- Don't touch the live hub on port 3001 or `.hub/`; test on a scratch hub with temp folders. Code that writes into the home folder takes its paths as options, off by default.
- Every question to Luka is a clickable card, recommended option first.
- Say plainly what was and was not verified.

## End of session

Checks pass; update the execution plan's Slice 2 row and notes, the ledger rows, `STATE.md` (under 2,400 chars; older Done entries to `docs/archive/state-log.md`); write the Slice 3 kickoff; clear leftovers; end with `Status: Finalized` or the next moves.
