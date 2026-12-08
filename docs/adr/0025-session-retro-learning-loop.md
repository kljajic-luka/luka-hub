# 0025. Session retro: a cheap-model learning loop with a high bar

- Date: 2026-12-08
- Status: Accepted (slice 1 in PR #31)
- Deciders: Luka (10 interactive answers), Claude Code
- Amends: ADR 0014 (decision 10 and its "Do not build" list), ADR 0009 (Distill & Approve)
- Idea: `docs/ideas/2026-12-08-session-retro-learning-loop.md`

## Context

Every worktree in the hub is a small AI-native company: an agent ships a slice of product, and Luka reviews it. Each finished session holds what the next one needs to know: the correction Luka had to make, the command that kept failing, the approach that finally worked. Today that knowledge is lost unless Luka presses **Distill** by hand, and in practice he rarely does (ADR 0014: 6 proposals, 0 approved).

ADR 0014 kept "LLM judges, scoring, nightly consolidation" out because there was no data. This ADR adds exactly one judge, a cheap triage pass. It exists to keep the expensive writer and Luka's attention for the few sessions that are worth learning from.

## Guiding bar

**A retro proposes only practices that change how future work is done.** It is not a session log. Zero lessons is the normal result. A proposal must pass the playbook test: *would a senior engineer at a top AI-native startup put this in the team playbook, and would it change what an agent does next session?* Task trivia, generic advice ("write tests"), and anything already in the lessons file are rejected. No over-engineering: each slice has to earn the next.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Trigger | **Natural boundaries.** The retro runs when a thread goes idle for 20+ minutes after a finished run, or when Luka taps **End session**. Slice 2 adds PR merged or closed and worktree removed. No new habit. |
| 2 | Model | **Tiered cascade.** `gemini-4-hydrogen` at low effort (Luka's Google AI Pro quota) triages the session: is there a playbook-grade practice here? Only sessions that pass go to **Claude Sonnet 5.5 at medium effort**, which writes the lessons. Both run as no-tool side questions. |
| 3 | Evidence | **Friction signals plus receipts.** Before any model runs, the hub extracts friction signals from the stored thread at zero quota: Luka's corrections, failed tool steps, failed checks (tests, typecheck, lint, build), run errors and repeated failing commands. Every proposed lesson cites the signals it came from, and each receipt links to the message. |
| 4 | Form | **Lesson ladder.** The writer picks the strongest form a lesson can take. Slice 1 has two rungs: a `LESSONS.md` line, or a rule in the repo's `AGENTS.md`. Slice 2 adds a skill, a hook or lint rule, and a regression test. Luka sees the form and the exact text before anything is written. |
| 5 | Approval | **Retro deck plus phone push.** Retro lessons show one card at a time (Accept / Edit / Drop) with the form, the why and the receipts. Approving writes into the thread's worktree, so the lesson is committed with the work (unchanged from ADR 0014). Slice 2: an iPhone push opens the deck. |
| 6 | Lifecycle | **Living lessons** (slice 3). Each retro checks whether existing lessons were followed or violated. Repeat violations climb the ladder (rule → hook/test), near-duplicates merge, and lessons unused for 60 days are offered for retirement. |
| 7 | Coverage | **Everywhere Luka works** (slice 2). Hub runs first, then plain `claude` CLI transcripts (`~/.claude-personal/projects`) and Antigravity conversations for registered workspaces. |
| 8 | Scope | **Local first, auto-promote** (slice 3). Lessons land in the repo. When the same lesson appears in two or more repos, the retro proposes promoting it to `~/luka-brain` as a company-wide rule. |
| 9 | Budget | **Capacity-aware.** The friction gate costs nothing. Triage skips when the active Google account's Gemini quota is low. The Sonnet writer runs only while Claude's 5-hour window has at least 30% left; otherwise the retro waits in a queue and retries when the window resets. A retro never takes quota from real work. |
| 10 | Rollout | **Slice 1 now, measure.** Ship slice 1, use it on Rhythm for a week, then decide slices 2 and 3 on evidence. |
| 11 | Stranded lessons | **Own lessons PR** (slice 2; added 2026-12-08 after first use). If the thread's branch is merged, missing or older than a day, Accept writes the lesson on a fresh `chore/lessons-<date>` branch from `main`, and one PR collects the day's lessons. A lesson never gets stranded in a worktree that won't ship. |

## Slice 1 (this PR)

- `apps/server/src/retro.ts`: `extractFrictionSignals` (deterministic), `triageSession` (Hydrogen), `writeRetroLessons` (Sonnet medium), `runSessionRetro` (orchestration with a capacity gate) and an idle scheduler.
- `session_retros` table: one row per retro with its status (`skipped`, `waiting_capacity`, `done`, `error`), signals, triage verdict and the last message covered, so a session is never retro'd twice for the same messages.
- Proposals reuse `review_items` (`kind: "lesson"`, `payload.source: "retro"`, plus `form`, `why`, `receipts`). Approving an `agents-rule` appends to a `## Learned rules` section of the worktree's `AGENTS.md`; a `lesson` appends to the mapped lessons file as before.
- Routes: `POST /api/threads/:id/retro` (End session), `GET /api/threads/:id/retro` (latest status).
- Web: a retro deck inside the review sheet and an **End session** action.

## First use (2026-12-08)

The idle scheduler ran by itself on two hub threads: one retro proposed 2 lessons, the other was skipped by triage. Luka accepted one and dropped one. The accepted lesson exposed two gaps. It went into a worktree whose branch never shipped (decision 11). And the hub repo had no lessons kit, so nothing would have read it. The hub now has the same kit as Rhythm: `docs/LESSONS.md` plus rule 9 in `AGENTS.md`, and the Hub workspace's lessons role points at `docs/LESSONS.md`.

## Consequences

- Learning no longer depends on Luka remembering to press Distill.
- The cascade keeps cost near zero for ordinary sessions: most stop at the free friction gate or at Hydrogen triage.
- The `hub-lessons` per-turn block stays removed. The retro is the automatic path for lessons; Distill still drafts lessons, decisions and ideas when Luka asks.
- Set `HUB_RETRO=off` to stop the idle scheduler; End session still works.
- What to measure by 2026-12-15: retros run, share skipped by gate or triage, lessons proposed vs. approved, and whether approved lessons stop recurring.
