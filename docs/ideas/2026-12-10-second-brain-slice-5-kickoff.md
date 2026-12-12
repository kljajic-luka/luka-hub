# Kickoff prompt: personal second brain, slice 5 (decision replay, hit counts, drift script)

- Date: 2026-12-12
- Author: Claude Code
- Decisions: [ADR 0042](../adr/0042-personal-second-brain-decisions.md) decision 14 and its Slice 4 amendments. Plan: [execution plan](2026-12-10-second-brain-execution-plan.md) (Slice 1 gate notes, Slice 3 and 4 "Found for later slices").
- Use: start a hub thread in `~/projects/luka-ai-hub` (personal profile, `CLAUDE_CONFIG_DIR=~/.claude-personal`) and say "Run the kickoff in `docs/ideas/2026-12-10-second-brain-slice-5-kickoff.md`".

---

You are building Slice 5, the last slice of the personal second brain in the Luka AI Hub. One session, one PR. Its stop gate says when to stop building and use the brain.

## Preflight (stop and tell Luka if a step fails)

1. `git fetch origin && git log origin/main --oneline | head -5` shows the squash commit of second brain Slice 4 ("second brain Slice 4"). `npm run brain -- check` prints no error.
2. Check `git branch --show-current` (the hub names the branch); never commit on `main`.
3. In a hub worktree, run `npm ci`, link `node_modules/@luka-ai-hub/{core,server,web}` to `../../packages/core`, `../../apps/server`, `../../apps/web`, run `npm run build`, then `npm run typecheck`.
4. Check the live hub runs Slices 1-4: `git -C ~/projects/luka-ai-hub log --oneline -1` is at or after the Slice 4 commit. If not, say so (the replay can still run; the live `provenance` and `brain_digest_weeks` data will be thin).

## Read first

`AGENTS.md`, `STATE.md`, `docs/LESSONS.md`, ADR 0042 (decision 14 and the amendments), the execution plan (Slices 1, 3, 4, 5), `ops/eval-handoff.mjs` (the SQLite replay pattern), `apps/server/src/brainDigestStore.ts` (`brain_digest_weeks`, `recentWeeks`), `apps/server/src/autoRun/lessonGovernance.ts` (`MAX_ACTIVE_LESSONS`, `MAX_ACTIVE_LESSON_TOKENS`), `packages/core/src/brain/brainFts.ts` (`brainFtsDocs`, `writeBrainFts`), `ops/brain/brain.mjs`, and Slice 1's 18 easy replay cases and runner in `.hub/runs/62835821-d482-4ccf-8ca5-9fa0a1c395e2/outputs/replay/` (read only).

## Already built (do not rebuild)

Slices 1-4: `core.md` with its cap, the sanitizer, `private/`, the compile into each engine's files, `brain_fts`, Claude's `--append-system-prompt-file` (no compact hook: the core survives `/compact` once), local capture and Say-Back, the Stage 5 resolver, the Sunday lint and digest, CLI deny rules on hub Claude turns, `source_trust`, "Copy Grok-safe pack".

## Decisions already made (do not re-ask)

ADR 0042 decision 14: a 40-case blind paired Decision Replay (exact two-sided McNemar's test, human-graded), a zero-LLM Sunday 3-number script (`had_preference_correction` CUSUM over a rolling 15-session window, a rolling 20-case replay score, a Brain Hygiene Ratio with `cited_count` / `last_cited_at`), and an on-disk `docs/LESSONS.md` cap (`B13`). Cases are hard ones only: keep a case only if a no-brain run misses it at least once in 3 tries (Slice 1's easy cases scored 78% with no brain).

## Ask Luka first (one round of cards, recommended first)

1. Who grades the replay: Luka blind in the hub (recommended: the decision says human-graded; about 40 cards once) or exact-match on the option letter like Slice 1 (faster, measures less).
2. The `docs/LESSONS.md` cap: archive the oldest lessons beyond 40 lines into `docs/archive/lessons-log.md` (recommended: same pattern as `STATE.md`), or refuse new lessons over the cap until Luka prunes.

## The slice

1. Freeze 40 decision forks from `.hub/hub.sqlite` (read only) into `~/luka-brain/review/eval-cases/` (15 UX/taste, 15 architecture/scope, 10 killed-idea traps), keeping only cases a no-brain run misses at least once in 3; a replay CLI (`npm run brain -- replay`) with shuffled A/B, no-brain vs. with-brain, exact McNemar and a paired t-test.
2. A one-tap `had_preference_correction` toggle on hub threads.
3. `brain_hits` in SQLite (`cited_count`, `last_cited_at`) fed when a turn cites a brain id (`go-`, `pr-`, `ki-` ids or `[Brain tension: ...]`), and the `docs/LESSONS.md` cap with its test.
4. The zero-LLM Sunday script: re-explanation CUSUM, the rolling replay score, the hygiene ratio, plus the digest's 4-minute / 40% gate from `recentWeeks()`; output into `review/health.md` and one line on Home.

Out of scope: new capture stages, new engines, the interpreter gap in the deny rules (needs a sandbox), the `claude -p` second opinion (unless Luka asks).

Done means: the replay run on real cases with the McNemar result reported; tests for the cap, `brain_hits` and the CUSUM; `npm run brain -- check` clean; ledger rows P13, P14, B13, S18 updated.

Stop here if: alignment clears 75-80% with the brain, the weekly review stays at or under 4 minutes, and live re-explanation stays at or under 15%. Then stop building infrastructure and use the brain.

## Rules

- Personal accounts only; $0 extra spend; no new paid keys.
- Never commit on `main`. Small Conventional Commits. `node ops/qa/checks.mjs` before pushing (without the hub session's `GROK_BOT_WEBHOOK_*` and `GIT_CONFIG_*` variables); then `gh pr create` and `gh pr merge --squash --auto --delete-branch`, check `mergeable`, and watch the PR until it is MERGED.
- Don't touch the live hub on port 3001 or write to `.hub/`; read `.hub/hub.sqlite` read-only. Test on a scratch hub with temp folders. Code that writes into the home folder takes its paths as options, off by default.
- Every question to Luka is a clickable card, recommended option first.
- Say plainly what was and was not verified.

## End of session

Checks pass; update the execution plan's Slice 5 row and notes, the ledger rows, `STATE.md` (under 2,400 chars; older Done entries to `docs/archive/state-log.md`); clear leftovers; end with `Status: Finalized` or the next moves.
