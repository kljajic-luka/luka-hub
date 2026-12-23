Files 09 (ADR 0082): remove the old cards. The switch `filesInReply`, the three old components and their rows in the UI spec go, so there is one way to show a file. Opus 5.6 medium.

Session title: Files 09 · Remove old cards
Section: 7 · Files

Before you start, ask Luka whether he went back to the old cards since Files 07, and how the files and the points feel on his phone, and whether the three real turns of Files 08 may run now (`luka-files-point.md`). Use the question tool, recommended option first. Stop if he went back. Fix what feels wrong before anything is removed.

Start from fresh `origin/main` in a worktree, on a branch named `refactor/files-one-way`. Read ADR 0082 and "How it is built" in `docs/ideas/2026-12-22-files-in-the-thread/README.md`.

1. Find who still uses `OutputCard`, `RunOutputs` and `OutputPreviewModal`: Auto Runs, a message without a run, and the inspector may. Give each one the new view, or say why it keeps a part.
2. Remove the switch `filesInReply` (`grep -rn "filesInReply\|HUB_FILES_IN_REPLY" apps packages ops docs`), `apps/web/test/filesOff.test.ts` and its fixture. The hub's start file sets the switch: a value nobody reads must do no harm.
3. Old messages keep working: a reply from before Files 01 and one from before slice 04 look right, with a test for each.
4. Remove the old rows in `docs/ui-spec.md` and the checks in `ops/qa/scripts/` that only looked at the old cards.
5. Nothing else changes. `files-stage.mjs`, `files-stage-use.mjs`, `files-touch.mjs` and `files-mark.mjs` in `ops/qa/scripts/` pass, and `node ops/qa/iphone-sim.mjs --files` with a simulator of its own (`xcrun simctl create <name> "iPhone 17"`, then `--device <name> --derived <folder>`).

Done when the three old components are gone and the PR is merged. Then the workstream is finished: archive its sessions and remove the section. Versions and the before and after are a slice of their own, only if Luka misses them.
