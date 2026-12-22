Files 05 (ADR 0082): while it works. A growing row shows the files of a running turn, and at the end each one moves into its place in the reply. Done when there is no layout shift, no duplicate, and it is correct after a reconnect. Switch still off. Opus 5.6 high. Kickoff below.

Session title: Files 05 · While it works
Section: 9 · Files

Start from fresh `origin/main` in a worktree, on a branch named `feat/files-while-it-works`. Read ADR 0082, "Where it appears" and "How it is built" (Live, Web) in `docs/ideas/2026-12-22-files-in-the-thread/README.md`, look at `chosen-running.png` and play the first tab of `mock.html` there. Then read `apps/web/src/features/files/` (start with `placement.ts` and `InReply.tsx`), `apps/web/src/hooks/useThreadScrollLock.ts`, `apps/web/src/utils/outputCollections.ts`, `apps/server/src/runFiles/service.ts` and their tests.

1. Failing tests first, on pure functions: the run's live files and the streamed text in, the row out. Cover a file that is being made, one that becomes ready, a new version of one, more files than the row shows, a file the text has already named, and the same snapshot sent twice.
2. The row under a running reply: one box for each picture or design, in the order they started, a quiet empty box while a file is made, then its small picture in the same box. Documents and other files are only counted. It has one height from the first file on, so a file that arrives never moves the page. It replaces the live card (`RunOutputs` with `live`) when the switch is on.
3. A new version swaps the picture in its box. Nothing jumps and nothing is added.
4. The end of the run: a picture moves from the row to its place in the reply, with the hub's motion tokens, and none with Reduce Motion or from the keyboard. No file is in both places in any frame.
5. The line being read stays where it is, for a reader who scrolled up and for one who follows the end, on the Mac and on the phone.
6. A reconnect, a reload in the middle of a run, a second device and a stopped or failed run each end with the same page as a run that was watched from start to end.
7. Off is as after Files 01: `apps/web/test/filesOff.test.ts` passes with its fixture unchanged.
8. Check at 390, 1024 and 1440 px in light and dark, with the keyboard and VoiceOver names. The row says how many files are ready without reading out each one. Motion needs a recording in the pull request.

What Files 04 left to build on:

- `placeFiles` decides everything for a finished reply. `InReplyContext` has `live` and `placed`; while the run works `placed` is empty and only names are drawn.
- A name without a record says "not ready yet" while the run works, and "File unavailable" only at its end.
- `Tile` with `boxesOf` gives a picture its box from the record alone. `Figure` keeps the boxes it started with, so a size that arrives later moves nothing.
- With the switch on the live card still stands under a running reply, and at the end the figures are drawn new. That is the duplicate this slice removes.
- The thread keeps the line at the top edge still. It cannot when that line itself is replaced: a list that becomes a queue at the end, or a name whose words get longer.
- `HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake --script ops/qa/scripts/files-in-words.mjs --widths 1440 --themes dark` streams a reply with 27 files and checks names, reading position, loading pictures, keyboard, queue and wall. One process for each width can run at the same time. `live-pictures.mjs` beside it writes pictures over and over while the run works.

Done when there is no layout shift, no duplicate, and it is correct after a reconnect. Next step after merge: use it for a few days, then Files 06, the stage.
