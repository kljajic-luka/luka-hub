# Kickoff prompt: personal second brain, slice 3 (Brainstorm partner, BELIEFMEM resolver, Sunday digest)

- Date: 2026-12-12
- Author: Claude Code
- Decisions: [ADR 0042](../adr/0042-personal-second-brain-decisions.md) decisions 2, 3, 8, 10 and 11. Plan: [execution plan](2026-12-10-second-brain-execution-plan.md) (Slice 2 notes and "Found for later slices").
- Use: start a hub thread in `~/projects/luka-ai-hub` (personal profile, `CLAUDE_CONFIG_DIR=~/.claude-personal`) and say "Run the kickoff in `docs/ideas/2026-12-10-second-brain-slice-3-kickoff.md`".

---

You are building Slice 3 of the personal second brain in the Luka AI Hub. One session, one PR. At the end, write the Slice 4 kickoff.

## Preflight (stop and tell Luka if a step fails)

1. `git fetch origin && git log origin/main --oneline | head -5` shows the squash commit of second brain Slice 2 ("local capture, Say-Back and provisional records"). `npm run brain -- check` prints no error. Luka has graded the Slice 2 candidates (thread output `say-back-real-walks.md`); if more than half were junk, stop: the plan says tighten the prompt first.
2. Check `git branch --show-current` (the hub names the branch); never commit on `main`.
3. In a hub worktree, link `node_modules/@luka-ai-hub/{core,server,web}` to `../../packages/core`, `../../apps/server`, `../../apps/web`, run `npm run build`, then `npm run typecheck`.
4. `ls ~/luka-brain/topics/provisional` (the records Slice 2 filed from real walks, if any) and `which llama-server`.

## Read first

`AGENTS.md`, `STATE.md`, `docs/LESSONS.md`, ADR 0042, the execution plan (Slice 2 and 3), `packages/core/src/brain/capture.ts` (`buildExtractionPrompt`, `verifyCandidates`, `pickProvisional`), `packages/core/src/brain/provisional.ts` (`listProvisionalRecords`, `isProvisionalExpired`), `packages/core/src/brain/brainFts.ts` (`searchBrainFts`), `apps/server/src/brainCapture.ts` (`BrainCaptureService`), `apps/server/src/localModel.ts` (`LlamaServerModel`), `apps/server/src/walkCaptureStore.ts`, `apps/web/src/components/SayBackCard.tsx`, `apps/server/src/distill.ts` (`approveReviewItem`, `graduateReviewItem`), `apps/web/src/components/RetroDeck.tsx`, `packages/core/src/store/layeredContextStore.ts` (`buildContextBundleWithMeta`), `apps/server/src/server.ts` (`deps.brainDelivery`, `forAgent`).

## Already built (do not rebuild)

Slice 1: `core.md` with its cap, the sanitizer, `private/`, `<user_memory_data>`, killed ideas in bundles, the compile into each engine's files, `brain_fts`. Slice 2: the `brainstorm` thread kind and turn provenance, the local Qwen3.5-9B on `llama-server` (shared lock with whisper), Stages 0, 1, 3 and 4, the 3-part Say-Back card, up to 3 provisional records per walk in `topics/provisional/` (21 days, one commit each, one-tap revert, expiry to `archive/expired/`), provisional records in `brain_fts`.

## Decisions already made (do not re-ask)

ADR 0042: pushback only in brainstorms and planning (2); name a clash once as `[Brain tension: <id>, <date>]`, then follow Luka (3); Sunday Weekly Diff Digest of at most 7 cards, human click only for `core.md` edits, conflicts with confirmed records, promotions and sensitivity downgrades (8); Sunday read-only lint (10); Brainstorm standing prompt: anti-anchoring for the first 2 turns, brain-grounded pushback, pre-mortem or steelman before converging, at most 3 constraint bets, at most 1 resurfaced open question, replies of 120 words or less on a walk, 3-part wrap (11). Escalation to `claude -p` only for cloud-safe material.

## Ask Luka first (one round of cards, recommended first)

1. Where the Sunday digest lives: a card on Home on Sunday mornings (recommended: no new place to remember) or a section in Review.
2. How the Say-Back starts: by itself 10 minutes after the last spoken turn of a brainstorm (recommended: removes the manual step Slice 2 left) or keep the "Wrap up the walk" tap.

## The slice

1. The Brainstorm standing prompt, sent only on `brainstorm` threads (and planning threads if Luka says so), next to the brain core.
2. Stage 5 BELIEFMEM resolver: each new provisional record is classed `EXP` / `REV` / `DUP` / `CON` / `TENSION` / `DROP` against `core.md` and the top 5 `brain_fts` hits, on the local model; only cloud-safe `core.md` clashes may go to `claude -p`.
3. The Sunday read-only lint into `~/luka-brain/review/lint-report.md`: contradictions, claims older than 90 days unverified, expired provisionals, cap breaches, 2-repo / 14-day promotion candidates.
4. The Weekly Diff Digest: at most 7 cards, each with the verbatim quote and the prior / proposed text, one tap to Accept (confirm the record), Edit, Drop or revert.
5. If Luka picks it: start the Say-Back by itself after 10 quiet minutes.

Out of scope: Claude and Antigravity hooks, the Grok-Safe Pack, CLI deny rules, the 40-case replay and CUSUM.

Done means: tests for the resolver classes, the lint checks, the 7-card cap and the standing prompt only reaching brainstorm threads; one real Sunday digest shown to Luka from the records Slice 2 filed; `npm run brain -- check` clean; ledger rows P06, P07, P12 (and S13 if touched) updated.

Stop here if: the weekly review takes more than 4 minutes, or Luka accepts fewer than 40% of the digest cards two weeks running (tighten the Stage 3 confidence gate instead of adding complexity).

## Rules

- Personal accounts only; $0 extra spend; no new paid keys.
- Never commit on `main`. Small Conventional Commits. `node ops/qa/checks.mjs` before pushing; then `gh pr create` and `gh pr merge --squash --auto --delete-branch`, and check `mergeable`.
- Don't touch the live hub on port 3001 or `.hub/`; test on a scratch hub with temp folders. Code that writes into the home folder takes its paths as options, off by default.
- Every question to Luka is a clickable card, recommended option first.
- Say plainly what was and was not verified.

## End of session

Checks pass; update the execution plan's Slice 3 row and notes, the ledger rows, `STATE.md` (under 2,400 chars; older Done entries to `docs/archive/state-log.md`); write the Slice 4 kickoff; clear leftovers; end with `Status: Finalized` or the next moves.
