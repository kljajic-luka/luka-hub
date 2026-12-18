# 0072. Lessons become checks: design first, then a check, prose last

- Date: 2026-12-16
- Status: Accepted by Luka (2026-12-16, four decisions). Slice 1 converted luka-hub's `docs/LESSONS.md` (PR #332); slice 2 changed the retro (built, below). The shared agent guards (item 4 under "In another repo") are not built yet.
- Amends [0025](0025-session-retro.md) decision 4 (the lesson ladder) and decision 6 (repeat violations climb the ladder).
- Ledger rows: S13 in the [hub architecture ledger](../research/2026-12-06-strategy-hub-architecture/ledger.md), B13 in the [AI-native blueprint ledger](../research/2026-12-08-strategy-ai-native-blueprint/ledger.md).

## Context

`docs/LESSONS.md` reached its cap of 40 lines. Each line is a rule an agent has to read, remember and apply at the right moment. Some still failed: the rule to ask questions with the question tool was already in `AGENTS.md` rule 5, yet agents typed questions out twice more, and it took two lesson lines to say so.

Lauren Tan's talk "All Code Is Slop (Except Mine)" and her pstack skills give a better order. When an agent makes a mistake, first ask whether the design can make it impossible. Then ask whether a deterministic check (lint, type, test, hook, preflight) can catch it. Only when neither works, write a prose rule. A check's message tells the agent the root-cause fix, not a workaround. This matches Luka's own taste: code-enforced guardrails beat prompt wishes (`pr-2026-002`).

ADR 0025 already has a ladder (a lesson line, an `AGENTS.md` rule, later a hook or test), and `graduateReviewItem` can mark a lesson `[Check]`. But nothing drafts the check itself (S13: "Missing: drafting the lint rule or test itself"), so in practice every lesson stayed prose.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Scope | **A hub feature for every project**, not only luka-hub. Mali Ritam and any later repo get the same loop. |
| 2 | Retro | **The session retro proposes a check first**, and a `LESSONS.md` line only when no check fits. The order is fixed: design change, then check, then prose. |
| 3 | Approval | **One tap.** Luka approves building a proposed check and opening a PR, not its merge. Target- and change-specific restrictions take precedence. A separately authorized landing workflow may merge under those restrictions. |
| 4 | First step | **Convert luka-hub's own `docs/LESSONS.md` first** (slice 1, this PR), by hand, so the retro change in slice 2 has worked examples to copy. |

### What every check must have

1. **A planted-bug test.** The test feeds the check the mistake from the lesson and expects it to fire. Removing the check must turn the test red.
2. **A message that names the fix.** The agent reads the fix, not a ban: "reset to `$(git merge-base HEAD origin/main)`", not "don't reset".
3. **No false alarms worth a habit.** A check that blocks the agent lets the second attempt through or fails open when it breaks, so a false alarm costs one turn at most.
4. **The lesson line leaves.** Once the check lands, the line is removed from `docs/LESSONS.md`, and `docs/archive/lessons-log.md` keeps a one-line pointer to the check.

A design change is not built in the same session as the sort. It gets a kickoff in `docs/state/next/`, and its lesson line stays until the change lands, unless `AGENTS.md` already states the rule.

## Slice 1: luka-hub's lessons

The PR description holds the table: each of the 40 lines, its class and one line of reasoning. In short: 6 lines became 4 checks, 8 lines map to 5 design changes, 5 lines were deleted, and 21 stay as prose. The file drops from 40 to 27 lines.

| Check | Where | Lessons |
|---|---|---|
| A closing message that ends with a typed question goes back to the agent, which asks it with the question tool | `ops/hooks/askAsCard.mjs` (Claude Code Stop hook) | 2026-12-11, 2026-12-12 (questions) |
| `git reset --soft main` and `pgrep -f` wait loops are stopped, with the fix | `ops/hooks/bashGuard.mjs` (PreToolUse hook on Bash) | 2026-12-14 (reset), 2026-12-13 (pgrep) |
| The full checks fetch `origin/main` and stop when the branch lacks it | `ops/qa/freshBase.mjs`, called by `ops/qa/checks.mjs` | 2026-12-12 (main moved) |
| No App Transport Security exception in the shipped iPhone app | `ops/qa/preflight.mjs#checkIosTransport` | 2026-12-11 (plain http) |

The hooks are wired in the repo's `.claude/settings.json`, so they run in every Claude Code session in this repo, hub threads included. A dry run of the Stop hook over the last 214 turn ends in this repo's transcripts flagged 9. All 9 were real questions to Luka.

The design changes, each with a kickoff in `docs/state/next/`:

- `lesson-design-test-env.md` (built, Lesson checks 03): tests run with a temporary home folder and without the hub session's variables. `vitest.config.ts` pins the `forks` pool and runs `ops/qa/testSetup.mjs`; `packages/core/test/testEnv.test.ts` is the planted proof.
- `lesson-design-land.md`: one command opens the PR, turns on auto-merge, checks that it can merge, and returns only at MERGED.
- `lesson-design-ios-clean-state.md`: every iPhone UI test starts from a clean app state.
- `lesson-design-branch-name.md`: the hub never renames a branch under a running agent.
- `lesson-design-replay.md`: the Decision Replay checks its no-brain arm with a canary and hides option reasons.

## Slice 2 (built): the retro proposes a check

### What the retro outputs

The writer (ADR 0025 decision 2) returns one proposal per mistake, with the strongest rung it can defend:

```json
{
  "mistake": "Reset the branch onto a moved main; the next commit reverted another PR",
  "receipts": ["s4", "s7"],
  "rung": "check",
  "check": {
    "kind": "hook",
    "surface": ".claude/settings.json + ops/hooks/bashGuard.mjs",
    "rule": "deny `git reset --soft` onto main",
    "message": "Reset to the branch's own base: git reset --soft $(git merge-base HEAD origin/main), then merge main as its own step.",
    "plantedBug": { "input": "git reset --soft origin/main", "expect": "denied, message names merge-base" }
  },
  "whyNotDesign": "The hub cannot stop git commands it does not run.",
  "prose": null
}
```

- `rung` is `design`, `check` or `prose`. `whyNotDesign` is required for a check, and `whyNotCheck` for prose, so the writer has to argue down the ladder rather than default to text.
- `surface` must be one the project already has. Before the writer runs, the hub lists the project's check surfaces at zero quota: `package.json` scripts, the lint config, the test runner, a preflight script, CI workflows, `.claude/settings.json` hooks, git hooks, `.swiftlint.yml`, XCTest targets. A check never needs a new tool in the project.
- A `design` proposal becomes a kickoff file, not a card that builds.

### The approve card

One card per proposal in the retro deck (and the Inbox), at most three choices (`pr-2026-004`):

- **Title:** the mistake, one line.
- **Body:** the kind and surface, the message exactly as the agent will see it, and the planted bug in two lines.
- **Buttons:** **Add this check** (recommended), **A lesson line instead**, **Drop**.

**Add this check** starts a session in that project's own worktree from fresh `main`, with the project's default engine. Its kickoff: build the check on the named surface, add the planted-bug test and show it red without the check, run the project's own full checks, remove the lesson line if there was one, open a PR, and stop. The card does not carry a trusted merge grant bound to the target, changed paths, and checked head; even a Hub display name or green CI cannot supply it. The card turns into a status chip (building, owner review, merged only when reported by GitHub). If CI fails twice, the card comes back as "needs you" with the reason. A separate Hub-authorized workflow can still merge an eligible Hub PR after verifying the target, change class, and exact-head checks. For founder-gated changes, the founder owns the merge. Do not use the build card to bypass either path. In-flight sessions started with an older kickoff retain their original status labeling; this change does not cancel any already-queued merge.

### In another repo (Mali Ritam)

Mali Ritam is an iPhone app in Swift with its own `AGENTS.md`, CI and lessons file. The loop is the same, and only the surfaces differ:

1. The hub's workspace record already knows the repo and its lessons role (`workspaceMap.ts`). The surface scan finds XCTest targets, the CI workflow, and `.claude/settings.json` if present.
2. A mistake like "a UI test passed alone and failed in the full run" becomes an XCTest base class that resets state, or a CI step. A mistake about an agent's own commands becomes a hook.
3. The agent follows Mali Ritam's `AGENTS.md` for branch names, checks and merge rules, and opens the PR on Luka's personal GitHub account (ADR 0039).
4. **Guards that are about the agent, not the code** (the question hook, the Bash guard) are the same in every repo. Slice 2 moves them to one shared place the hub installs into each registered project, and only with Luka's yes for each project. Editing the user-level Claude settings is also a choice Luka makes, never a silent default.

Hooks run only in Claude Code. Codex and Antigravity see the same mistakes through the project's lint, tests and CI, which is one more reason to prefer those surfaces when both fit.

### As built

The sketch above holds, with these choices:

- The scan is `scanCheckSurfaces` in `apps/server/src/checkSurfaces.ts`. A surface matches by path, by a file inside a surface folder (a new test in `apps/server/test/`), or by a folder that holds one.
- A check the parser cannot keep (no real surface, no message, no planted bug, no `whyNotDesign`) drops to a lesson line, and the card says why. Prose without `whyNotCheck` is dropped. Every proposal carries a lesson line, which **A lesson line instead** saves.
- **Add this check** starts the session through `/api/chat/stream`, like any other turn, in an Edit thread of that project with its default engine. The chip reads the thread's status and its branch's PR through `gh` (no quota): a second failing CI head, a closed PR, or a session that errs, waits or ends without a PR turns it to "needs you". Merged is final.
- A design card's button is **Save the kickoff**: a file in `docs/state/next/` (or `docs/plans/` in a repo that has only that), written into the retro thread's worktree like a lesson.
- The cards live in the retro deck. The Inbox already lists each pending proposal as a row whose button opens that deck.

## Consequences

- Fewer prose rules to remember: 27 lines instead of 40. Each check runs on every session or every full check, whether the agent remembered it or not.
- `AGENTS.md` rule 9 now asks for a design change or a check before a lesson line.
- A full `node ops/qa/checks.mjs` now fetches `origin/main` first and stops when the branch is behind. `--only` runs skip that step, and so does CI.
- The Stop hook adds up to about 0.15 s to the end of each Claude Code turn in this repo (measured on a 57 MB transcript). It walks the transcript back from the end and stops at the person's last prompt.
- Not covered by a check: the "before any rehearsal that spends quota" half of the 2026-12-12 lesson. Rehearsal scripts don't call `checkFreshBase` yet.
