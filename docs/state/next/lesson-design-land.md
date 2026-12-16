Lesson checks 04 (ADR 0072, design): one command lands a pull request. It opens it, turns on squash auto-merge, checks that it can merge and returns only at MERGED, or with the fix to make. Opus 5.5 high.

Session title: Lesson checks 04 · One command lands a PR
Section: 5 · Lesson checks

From the lessons of 2026-12-11 (a conflicting PR starts no `verify`) and 2026-12-12 (Finalized while the PR was still open). Add `npm run land` (`ops/land.mjs`): `gh pr create` with the template, `gh pr merge --squash --auto --delete-branch`, `gh pr view --json mergeable`, then wait with `gh event listen` (never a polling loop) and exit 0 only at `MERGED`. On `CONFLICTING` or a red `verify` it exits non-zero and prints the next step (merge `origin/main`, or the failing check's name and log command). Tests use a fake `gh`. Then make `AGENTS.md` rule 7 point at the command instead of listing the steps.
