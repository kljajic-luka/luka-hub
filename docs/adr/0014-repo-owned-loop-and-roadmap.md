# 0014. Repo-owned loop, backup first, improve what exists

- Date: 2026-12-06
- Status: Accepted (brainstorm locked in; roadmap approved)
- Deciders: Luka, Claude Code
- Inputs: first-pass review of code and data; Gemini report "Personal AI Hub Architecture Strategy" (agreed in part, see below)
- Amends: ADR 0009 (where decisions and lessons live, per-turn `hub-lessons`), ADR 0013 (confirmed against Luka's brief)
- Keeps: ADR 0013 as written, full-access turns (`HUB_ALWAYS_EDIT`), every built feature

## Context

The hub is about 36k lines with 13 ADRs, all from 2026-12-06, but it has barely been used: `hub.sqlite` holds 4 threads, 25 messages, 0 output cards and 6 proposals (5 dropped, 1 pending, 0 approved), and `~/luka-brain/lessons` is empty. Nothing is backed up: the hub repo has no remote and 76 uncommitted paths, and `~/luka-brain` is not a git repo.

The context loop only reaches turns the hub runs itself, because context is injected as a prompt prefix (`apps/server/src/server.ts:609`). Rhythm (`~/Desktop/MaliRitam`) already runs its own loop in plain files that every agent reads natively: `AGENTS.md` (doc map + "Mandatory Session Workflow"), `docs/PROJECT_STATE.md`, `docs/HANDOFF.md`, `docs/TASK_BOARD.md`, `ios/DECISIONS.md`, `ios/CHANGELOG.md` and `.agents/skills/`. The hub looks for `STATE.md`, `docs/decisions` and `docs/lessons`, which Rhythm doesn't have. The one thing Rhythm lacks is a record of lessons, and the friction Luka named first is **agents repeating mistakes**.

Checked: the hub's agents don't load the NebCore skills. Hub Claude runs on `~/.claude-personal`, which has only skills synced from Luka's claude.ai account. Antigravity runs with its own HOME, and `agyAccounts.ts` doesn't link `~/.agents` into it. Only a plain `claude` on the host default `~/.claude` would load them.

## Guiding principle

**Only what closes the loop, and only what Luka will keep using.** No skill, file, store or feature is added because it might help. Existing features stay and get better at their job; new surface area has to earn its place with real use.

## Decisions (brainstorm answers, 2026-12-06)

1. **ADR 0013 wins over the brief.** Keep three Google AI Pro accounts with quota ranking across them and one-click switching. The brief's rule "no pooling quotas across accounts" is amended to **"no silent pooling"**: the hub suggests, Luka confirms. Luka accepts the Google ToS risk (as in ADR 0013).
2. **Each project's loop lives in its repo** as plain files every agent reads natively. The hub is the cockpit that reviews, curates and measures it.
3. **Friction to fix first: repeated mistakes.** The loop is judged by whether lessons get recorded and stop recurring.
4. **No feature freeze.** Building continues alongside real use on Rhythm, under the guiding principle above.
5. **Backup: private GitHub for both.** `git init` on `~/luka-brain`; create private repos on Luka's personal GitHub for the hub and the brain. Claude commits in logical chunks only after Luka confirms; **Luka pushes himself**. `.hub/`, `.env` and `hub.sqlite` stay ignored.
6. **Permissions: keep full access.** Edit turns keep `bypassPermissions` / `--dangerously-skip-permissions`; Luka accepts the risk on his single-user Mac.
7. **No Codex.** Not a fourth engine. The plain-file kit means it could read the loop later if that ever changes. *(Reopened 2026-12-11 by ADR 0050: undecided until the unified-workspace research is in.)*
8. **Per-repo kit = one lessons file.** Add `docs/LESSONS.md` (short dated entries: *mistake → rule*) and two lines in the repo's `AGENTS.md`: one in the doc map, one in the session-end step ("add a lesson when you were corrected or repeated a mistake"). The repo's existing files stay the source of truth; nothing is duplicated.
9. **The hub maps each repo's files.** Workspace settings in the hub list a path per role (`state`, `handoff`, `decisions`, `lessons`). For Rhythm: `docs/PROJECT_STATE.md`, `docs/HANDOFF.md`, `ios/DECISIONS.md`, `docs/LESSONS.md`. The repo itself is untouched. For workspaces with an `AGENTS.md`, the hub **stops injecting context as a prompt prefix**, since agents read the files themselves.
10. **Lessons: the agent proposes, Luka approves.** At session end the agent drafts the lesson. It goes to the existing review queue (or shows in the PR diff); one click approves it, and the lesson is committed into the repo's lessons file with the work. This replaces the per-turn `hub-lessons` augmentation.
11. **Global brain = cross-project only.** Move the hub-specific decisions in `~/luka-brain/decisions/` (several duplicated) into this repo's `docs/adr`. Fix the stale `~/luka-brain/AGENTS.md` (it still says "single Google account") and delete the 1970-dated `STATE.md`. Keep only lessons and preferences that apply to every repo.
12. **Everything built stays and gets better.** `/btw`, compact, output cards, the capacity switcher, voice and the rest are kept. Work goes into making them work well in the loop, not into removing them.

## Roadmap (approved order)

| # | Step | Effort | Impact |
|---|---|---|---|
| 1 | **Backup.** `git init` `~/luka-brain`, private GitHub repos for both, commit the hub's working tree in logical chunks after Luka's OK; Luka pushes | S | High |
| 2 | **Rhythm lessons.** `docs/LESSONS.md` + 2 `AGENTS.md` lines, on a feature branch per Rhythm's own workflow | S | High |
| 3 | **Workspace map.** Per-workspace role paths in the hub; no prompt-prefix injection where `AGENTS.md` exists | M | High |
| 4 | **Lesson approval.** Agent-drafted lesson → review queue → approve writes the repo's lessons file | M | High |
| 5 | **This ADR + brief.** Record decisions; amend the brief to "no silent pooling"; global brain cleanup (decision 11) | S | Med |
| 6 | **Check on 2026-12-20.** Lessons added, proposals approved, repeated mistakes in the friction log; improve the features that got used | S | Med |

**Must fix before Tailscale is set up:** `apps/server/src/auth.ts:139` trusts `Tailscale-User-Login` on loopback requests, so any local process could set it.

## Do not build

- Vector or embedding retrieval, LLM judges, scoring, nightly consolidation: there's no data to justify them yet
- Litestream or event sourcing: overkill for a single-user SQLite hub; the git backup is enough
- Node 24 upgrade for FTS5: FTS5 already works on Node 22.23.5
- Codex adapter (decision 7)
- Per-turn `hub-lessons` augmentation (replaced by decision 10)
- Anything that relies on the Gemini report's claim that Claude Max includes $100 API credits: unverified, check Anthropic's pricing page first

## Agreed with the Gemini report

Backup first; owning the brain; dropping per-turn hub-lessons; structure before prose; reading Rhythm's docs in place; its do-not-build list.

## Consequences

- The loop now works for sessions outside the hub (plain `claude`, `agy`, the Antigravity app) because the files live in the repo.
- The hub's `decisions/` and `lessons/` stores (ADR 0009) become views over each repo's mapped files instead of a parallel copy in `~/luka-brain`.
- Commits still happen only on Luka's confirmation, and Claude never pushes.
