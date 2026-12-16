Lesson checks 02 (ADR 0072): the session retro proposes a check before a lesson line, with a planted-bug proof and a one-tap card that opens a PR in that project. Opus 5.5 high. Kickoff below.

Session title: Lesson checks 02 · Retro proposes checks
Section: 5 · Lesson checks · 1/7

Start from fresh `origin/main` in a worktree. Read ADR 0072 (its "Slice 2" sketch is the spec), ADR 0025, `apps/server/src/retro.ts`, `apps/server/src/distill.ts#graduateReviewItem`, `apps/web/src/components/RetroDeck.tsx`, `apps/server/src/workspaceMap.ts` and `grep -i retro docs/LESSONS.md`.

1. A zero-quota scan of a project's check surfaces (package scripts, lint config, test runner, preflight, CI workflows, `.claude/settings.json`, git hooks, `.swiftlint.yml`, XCTest targets).
2. The writer returns the ADR's proposal shape (`rung`, `check`, `plantedBug`, `whyNotDesign` or `whyNotCheck`); a `design` proposal becomes a `docs/state/next/` kickoff.
3. The card: Add this check (recommended), A lesson line instead, Drop. Approve starts a worktree session in that project that builds the check, shows its planted bug red, runs the project's checks, opens a PR with squash auto-merge and waits for MERGED. The card becomes a status chip.
4. Rehearse on luka-hub and on a scratch copy of Mali Ritam (never its real `main`). Ask Luka before any change to the user-level Claude settings. Stop here if the writer cannot name a real surface for most mistakes: report that instead.
