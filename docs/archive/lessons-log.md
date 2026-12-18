# Lessons log

Older lessons moved out of `docs/LESSONS.md` when it went over 40 (ADR 0042 decision 14, ledger B13). Newest moves on top; each block keeps the lessons word for word.

## 2026-12-18 (Lesson checks 03: the clean test env; one pointer, the text is in git history)

- 2026-12-11 git and Grok tests failed only inside hub threads → design: `ops/qa/testSetup.mjs` (Vitest `setupFiles`) gives every test file a temporary home and drops the hub session's variables; `packages/core/test/testEnv.test.ts` proves it.

## 2026-12-16 (ADR 0072: lessons into checks; one pointer each, the text is in git history)

- 2026-12-11 typed questions → check: `ops/hooks/askAsCard.mjs` (Stop hook).
- 2026-12-11 plain http in the iPhone simulator → check: `ops/qa/preflight.mjs#checkIosTransport`; `ops/qa/iphone-sim.mjs` already adds the key to its scratch build.
- 2026-12-11 zsh loop to unset variables → deleted: the Bash tool refuses it, and `docs/state/next/lesson-design-test-env.md` removes the need.
- 2026-12-11 PR #109 conflict on `STATE.md` → deleted: `STATE.md` is generated (ADR 0068), and `AGENTS.md` rule 7 says to check `mergeable`.
- 2026-12-11 `xcodebuild` on the Mac mini → deleted: a machine fact, fixed with `xcode-select`.
- 2026-12-12 a test wrote into the real `~/.codex` → `AGENTS.md` rule 6; design: `docs/state/next/lesson-design-test-env.md`.
- 2026-12-12 Finalized while the PR was open → `AGENTS.md` rule 7; design: `docs/state/next/lesson-design-land.md`.
- 2026-12-12 main moved under the last checks → check: `ops/qa/freshBase.mjs`, run by `node ops/qa/checks.mjs`.
- 2026-12-12 typed lettered options → check: `ops/hooks/askAsCard.mjs` (Stop hook).
- 2026-12-13 the clean prompt's questions → deleted: `apps/server/test/tidyGate.test.ts` requires the real-call eval, and every "never" needs a check by ADR 0072.
- 2026-12-13 `pgrep -f` wait loop → check: `ops/hooks/bashGuard.mjs` (`wait-on-pgrep-f`).
- 2026-12-14 `git reset --soft origin/main` → check: `ops/hooks/bashGuard.mjs` (`reset-onto-moved-main`).
- 2026-12-14 Space scaled a button in 1 of 7 runs → deleted: `ops/qa/wait.mjs` rule 2 and the craft gate's focus emulation.

## 2026-12-14 (moved by engineering audit slice 3: the state is generated now)

- 2026-12-14: Two full check runs failed only on the STATE.md cap, because the file was trimmed by eye → after editing STATE.md, print its length and run `packages/core/test/brain.test.ts` before the full checks.

## 2026-12-14 (moved by engineering audit slice 2)

- 2026-12-10: In a hub thread worktree `tsc` failed with "has no exported member" on a fresh branch, because `@luka-ai-hub/*` resolved to the main checkout's older packages → in the worktree, `mkdir -p node_modules/@luka-ai-hub` and symlink `core`, `server`, `web` to `../../packages/core`, `../../apps/server`, `../../apps/web`, then build before typecheck; never pull or build in the main checkout, the live hub runs from it.

## 2026-12-14 (moved by auto-runs slice 4)

- 2026-12-11: A new craft check failed only after another check had left the inspector open, because the checks share one browser profile → each browser check clears the localStorage keys it depends on at its start and at its end.

## 2026-12-14 (moved by calm 05)

- 2026-12-11: A typecheck in a worktree failed on react-markdown types the change never touched, because its `node_modules` was older than `main`'s lockfile → run `npm ci` in the worktree (and re-link `@luka-ai-hub/*`) before chasing a type error outside your change.

## 2026-12-14 (moved by calm 04)

- 2026-12-11: When asking Luka to approve a prompt the hub will send to an outside bot or model → Show the exact payload the real builder will send, including appended briefs and defaults, not just your part, and check nothing in it competes with the approved question.

## 2026-12-13 (moved by quota recovery)

- 2026-12-11: A long check started with a bare `&` inside a foreground Bash call ran orphaned and sent no notification → start long checks with the tool's background option.

## 2026-12-13 (moved by the blocked-file fix)

- 2026-12-11: The C4 gallery flagged the shimmer text as 1:1 contrast because the shots checker read `background-clip: text` as transparent, and it silently skips any text whose colour computes to `oklch(…)` → when a QA check reports something surprising, read how it measures before changing the UI, and fix the checker in the same PR.

## 2026-12-13 (moved by Tidy up slice 5)

- 2026-12-11: The first self-update with a changed lockfile failed with `tsc: command not found`: the hub runs with `NODE_ENV=production`, so the updater's `npm ci` left out devDependencies, and the tests faked npm → anything the hub runs as a child (npm, builds) must be tried once under the hub's real environment (`NODE_ENV=production`), not only with a fake shell.

## 2026-12-13 (moved by Tidy up slice 4)

- 2026-12-11: `npm run craft:gallery` with a `--script` recording file timed out on the `/thread` shot and made no recording → run the gallery once without `--script` first; treat the recording as a separate, optional run and say in the PR when there is none.

## 2026-12-13 (moved by the keep-warm smoke tests)

- 2026-12-11: A policy module drafted in the scratchpad with tests that were never run had three wrong expectations when first run → run a draft's tests before describing it as ready, and never list an unrun test as prepared work.

## 2026-12-13 (moved by Tidy up slice 2)

- 2026-12-11: B2's ledger row went `partial` without a "Missing: …" sentence; the targeted test run (`research.test.ts`) passed but CI's `researchLibrary.test.ts` failed → after any ledger edit run the whole `npm test` (or `node ops/qa/checks.mjs`), not a guessed test file.

## 2026-12-13 (moved by Changes slice 4)

- 2026-12-11: The Craft Lab token writer passed its tests on a toy stylesheet and failed on the real one (`:root,\n[data-theme="dark"] {`), found only by a real Save → code that rewrites a repo file gets one test against the real file, and one real end-to-end run before the slice is called done.
- 2026-12-11: Phase A noted "no Xcode on this MacBook" and skipped compiling the iPhone changes, but sessions run on the Mac mini, where Xcode is installed → before saying a tool is missing, check this machine (`hostname`, `xcode-select -p`, `ls /Applications`); build the iPhone app after any `apps/ios` change.
- 2026-12-11: A Phase B gallery ran in the background while a rebase switched the same worktree to another branch, so the run built the wrong code and had to be thrown away → never switch branches or rebase a worktree while a background build, gallery or probe uses it; wait for its notification.

## 2026-12-13 (moved by agents slice e)

- 2026-12-11: The Mac window waited for the page's `firstPaint` while hidden (then at alpha 0) and only ever revealed on the timeout: WebKit doesn't run `requestAnimationFrame` in a window it thinks nobody can see → for reveal-on-paint, keep the window on screen at alpha 0 with occlusion detection off until reveal, and measure it (`ops/qa/launch-probe.mjs`) instead of assuming.

## 2026-12-12 (moved by guards)

- 2026-12-11: Gave Luka a `.env` line with `<the Gemini automation's webhook URL>` as its value, and he pasted it as is, so the first Deep Research run failed → never put a `<placeholder>` in a copy-paste block: fill in the real value yourself, or give the exact click path to copy it from and a separate line saying what to replace.

## 2026-12-12 (moved by the question rule)

- 2026-12-11: Told Luka "I'm blocked" on pushing/merging from an Antigravity turn instead of fixing the root cause (isolated `HOME` prevented `gh` from reading macOS Keychain) → Never stop at "I'm blocked" when Luka asks for an action: diagnose and fix the hub mechanism so future turns work seamlessly, and only ask Luka for the exact minimal step that genuinely requires his host permissions.

## 2026-12-12 (moved by quota kickoff)

- 2026-12-11: The updater's failed-build cleanup ran `git reset --hard` in the live folder assuming nothing else had touched it, while other sessions pull and switch branches there → before resetting a shared folder, check HEAD, branch and local edits are still as you left them, and name the commit you want instead of "whatever was there".

## 2026-12-12 (moved by Changes slice 2)

- 2026-12-11: Picked the next ADR number from main only, and a PR branch already held it (0044) → before numbering an ADR, also check open and recent PRs for `docs/adr/NNNN`.

## Moved 2026-12-12

- 2026-12-11: CI had failed twice on a test that commits (it sets `GIT_AUTHOR_NAME`, which beats `-c user.name`) while the app's cached PR status still said pending → code that commits sets the four `GIT_AUTHOR_*`/`GIT_COMMITTER_*` variables itself, and a check that looks stuck is read with `gh pr view <n> --json statusCheckRollup`.
- 2026-12-11: In a worktree session, `cd` into another repo or the scratchpad silently drops the Bash tool back into the main checkout, which the live hub serves → start every command with `cd <worktree>` and reach other folders with `git -C` or absolute paths.
- 2026-12-11: A run that drives a real agent, simulator and GitHub passed every test with fakes, yet its first real rehearsal threw away a correct fix (flaky gate), showed four unchanged screens as changed and would have put the agent's running commentary and local paths in a pull request → before calling such a pipeline done, rehearse it once for real against a local copy with only the outward service faked, and read every artifact it writes.

- 2026-12-06: Edited files while still on `main` → Run `git branch --show-current` and branch before the first edit.
- 2026-12-08: When git push or gh is denied by the session's permission settings → Stop retrying gh or push. Finish commits and the PR description locally, then give Luka the exact push, PR and check commands to copy and run in chat.
- 2026-12-08: Said Finalized while PRs, held runs, branches and worktrees from before a runner change were still open → before Finalized, merge or close what the old flow left, settle its runs and remove merged branches and worktrees, instead of listing them for Luka.
- 2026-12-08: Headless Chrome started in an agy turn (HOME has no keychain, ADR 0013) put "Keychain Not Found" on Luka's screen → start any browser through `launchChrome` in `ops/qa/cdp.mjs` (or with `--use-mock-keychain`), and never link a keychain into the account folders.
- 2026-12-08: Luka was told to relaunch the hub and opened the old Safari web app with the same name, which cannot start the server ("load failed") → name the exact app (`/Applications/Luka Hub.app`) whenever asking for a relaunch.
- 2026-12-08: Audited a worktree that was behind `main` and told Luka there was one research report when there were three → before reporting what the repo holds, run `git log HEAD..origin/main` and read from the latest main.
- 2026-12-09: Ran `grep --include=*.ts` unquoted in the Bash tool (zsh: "no matches found", so the check silently searched nothing) and used `sed -i` without a backup suffix (BSD sed) → quote globs (`--include='*.ts'`) or use the Grep tool, and edit files with Python or the Edit tool, not `sed -i`.
- 2026-12-09: Wrote `git push origin "refs/heads/$b:refs/heads/$b"` in the Bash tool (zsh reads `$b:r` as a modifier and mangled the refspec; the pushes failed safely) → write `${b}` with braces whenever a variable is followed by a colon, and push with explicit `refs/heads/` refspecs so `main` can never be hit by accident.
- 2026-12-09: Copied earlier replies' output files into a new run's outputs folder, so one thread held two cards with the same name and one was later deleted and broken → save each output once and point to the existing card; copy it again only when the old one is gone.
- 2026-12-09: When Luka has to do manual steps (commands, settings, account changes) → Give only the 3 or fewer steps he must do, as a short numbered list with one copy-paste command or exact click path each. Skip the audit dump, optional extras and background.
- 2026-12-11: Called the mini's push settings empty because `grep -o "^KEY="` prints only the name up to `=`, and missed `~/projects/MaliRitam` because a zsh glob with no match aborted the whole `ls` → check a setting by its value's length (never print secrets), and run a glob alone or with `(N)` before concluding something is missing.
