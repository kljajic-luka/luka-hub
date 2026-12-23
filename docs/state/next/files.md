Files 06 (ADR 0082): the stage. A click on a file opens it beside the thread on the Mac, with its versions and a before and after. Done when the clicked picture stays within 2 px and the draft is untouched. Switch still off. Use 01 to 05 for a few days first. Opus 5.6 high.

Session title: Files 06 · The stage
Section: 9 · Files

Before you start, ask Luka how the first days went (the question tool, recommended option first). If he rarely opens a file because the reply already shows enough, make the stage smaller: right slot and kept place only, no before and after. If he has not used it yet, ask whether to wait.

Start from fresh `origin/main` in a worktree, on a branch named `feat/files-stage`. Read ADR 0082 (decision 3), "Open, pick, point" and "How it is built" in `docs/ideas/2026-12-22-files-in-the-thread/README.md`, look at `chosen-stage.png` and open a file in `mock.html` there. Then read `apps/web/src/features/files/`, `apps/web/src/components/OutputPreviewModal.tsx`, `apps/web/src/features/changes-inspector/` (`useInspectorShellState.ts`, `useWorkspaceFiles.ts#openOutputPreview`), `apps/web/src/hooks/useThreadScrollLock.ts` and `apps/server/src/infra/db/runOutputs.ts`.

1. Failing tests first, on pure functions: which files the stage goes through and in which order, what Esc and close go back to, the width it gets and keeps, and which versions can be compared.
2. In a window of 1100 px or more the stage takes the one right slot (ADR 0043 decision 1), at 58% of the thread area to start, resizable, with its own saved width. It never shows together with the inspector. An inspector that was open comes back on close.
3. The thread narrows and the clicked picture stays at the same height on the screen, within 2 px, on open, on resize and on close. A name in the words counts too.
4. The message box is never covered and keeps its draft, its focus and its selection. Sending works with the stage open.
5. Narrower windows open the file full size over the thread, as the preview does today, with the message box still there. Swipe, pinch and the native message bar are slice 07.
6. Arrow keys go to the next file of the run, Esc closes, and the focus goes back to what opened it.
7. Versions: small dots for the earlier ones, and dragging across a picture compares the first with the latest. The hub keeps up to five earlier versions and already serves each one by its number, but no route lists them yet.
8. HTML made by an agent runs only on the stage, after a click, in the sandbox the preview uses now.
9. Off is as after Files 01: `apps/web/test/filesOff.test.ts` passes with its fixture unchanged, and a click opens the old preview.
10. Check at 390, 1024, 1100 and 1440 px in light and dark, with the keyboard, Reduce Motion and VoiceOver names. Motion needs a recording in the pull request.

What Files 05 left to build on:

- `InReplyContext.open(file, button)` is the one way a tile, a box of the running row, a name, the queue and the wall open a file. The stage goes behind it.
- `flight.ts` moves pictures between two places without one being in both. `sides` animates left, top, width and height on purpose: a transform ran a frame ahead of the surface around it. Measure in a new `ResizeObserver`, which fires after the thread has corrected its own place and before the paint.
- The thread keeps the last words still while the row goes away (`endOfRow` in `useThreadScrollLock.ts`) and adds blank room when it gets shorter (`roomFor`). Opening the stage changes the width of every line, which that code does not handle.
- A file can be opened while the run still works, and it can get a new version while it is open.
- `HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake --script ops/qa/scripts/files-while-working.mjs --widths 1440 --themes dark` notes every frame of five turns, about a minute for each width. Three widths can run at the same time. Its `WATCH` shows how to look at a frame as it is painted.

Done when the clicked picture stays within 2 px and the draft is untouched. Next step after merge: Files 07, the iPhone.
