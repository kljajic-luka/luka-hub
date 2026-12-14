# Kickoff prompt: close the brain's replay gaps, then re-run the 40 cases

- Date: 2026-12-12
- Author: Claude Code
- Decisions: [ADR 0042](../adr/0042-personal-second-brain-decisions.md) decision 14 and its Slice 5 amendments; Luka's call after the first replay (2026-12-12): "Propose core.md edits for the gaps, you accept, then re-run the 40".
- Use: start a hub thread in `~/projects/luka-ai-hub` (personal profile) and say "Run the kickoff in `docs/ideas/2026-12-12-brain-core-gaps-kickoff.md`".

---

You are closing the gaps the first Decision Replay found in Luka's second brain, then measuring again. One session. This is content work on `~/luka-brain/core.md`, not new infrastructure (ADR 0042 Slice 5: "next is content, not more infrastructure").

## Preflight (stop and tell Luka if a step fails)

1. `git log origin/main --oneline | head -3` shows "second brain Slice 5" (#188). `npm run brain -- check` prints no error.
2. `git -C ~/luka-brain log --oneline -1` shows "freeze 40 Decision Replay cases"; `~/luka-brain/review/eval-cases/` holds 40 cases and `review/eval-results/2026-12-12/grades.jsonl` 40 grades.
3. In a hub worktree: `npm ci`, link `node_modules/@luka-ai-hub/{core,server,web}`, `npm run build`.

## Read first

`AGENTS.md`, `npm run state`, the brain lines of `docs/LESSONS.md`, ADR 0042 (Slice 5 amendments), ADR 0014, ADR 0039, the execution plan's Slice 5 notes, `~/luka-brain/core.md`, and the first run's report (`replay-2026-12-12.md` in the Slice 5 thread's outputs; the same data is in `~/luka-brain/review/eval-results/2026-12-12/`: `cases.json`, `answers.json`, `grades.jsonl`, `score.md`).

## What the first run found (17/40 with the brain, 18/40 without, McNemar p = 1.00)

- pr-2026-002 ("code-enforced guardrails beat prompt wishes") was read as "sandbox everything": the brain arm chose sandboxing (e36) and `dontAsk` (e40) where Luka keeps full access plus targeted deny rules (ADR 0014, ADR 0051 4a).
- "Never push or force-push `main`" was read as "Luka merges every PR himself": both arms missed that agents squash-merge their own PRs with auto-merge on personal repos (ADR 0039, AGENTS.md rule 7) (e38, e39).
- No line says the hub has native iPhone and Mac apps around the web app (e34).
- Most other misses are small product calls (Return key, Live Activity text, density toggle scope) that a 1,400-token core cannot hold.

## Decisions already made (do not re-ask)

Luka accepts brain changes; the agent proposes (core.md no-go: no autonomous rewrites). The 40 cases stay frozen; re-run on the same cases. Grading stays blind in the thread.

## Ask Luka (one round of cards, recommended first)

1. The exact `core.md` edits: show each as before/after lines (at most 4 edits, the cap stays under 1,400 tokens), one card per edit with Accept / Edit / Drop. Write them only after his answers, in one brain commit.
2. Whether the re-run also gives the brain arm the repo's ADR titles (a context change, not a core change), or keeps the arm as the hub sends it today (recommended: keep it, so the run measures the core edits alone).

## The session

1. Propose the edits from the findings above. Keep the Taste Triplet form (principle. Yes / No). Check every edit against the other 36 cases so it does not flip a case the brain already got right.
2. After Luka accepts: edit `core.md`, `npm run brain -- check`, `npm run brain -- compile`, one local brain commit (no push).
3. Re-run: `npm run brain -- replay run --cases ~/luka-brain/review/eval-cases --out ~/luka-brain/review/eval-results/<date> --seed <date>`, show the 40 blind cards (`replay cards`, all 40 in one block, no recommended option), `replay grade`, `replay score`.
4. Report the paired result against the first run and against no-brain, per kind.

Out of scope: new replay or health features, new cases, per-repo context in the brain arm (unless Luka picks it in card 2).

Done means: accepted edits committed in the brain; the re-run graded with the McNemar result reported; the execution plan's Slice 5 notes and `docs/state/next/brain.md` updated in a small docs PR.

Stop here if: the brain arm clears 75-80% (the Slice 5 stop gate): stop building and use the brain. If it gains under 10 points again, stop tuning the core and record that per-repo context, not the core, is the lever.

## Rules

- Personal accounts only; $0 extra spend. Both replay arms run on Luka's own `claude` login.
- Never commit on `main` in the hub repo; the brain commit is local and never pushed.
- Every question to Luka is a clickable card, recommended option first (the blind grading cards have none, on purpose).
- Say plainly what was and was not verified. End with `Status: Finalized` or the next moves.
