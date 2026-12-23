Files 07 (ADR 0082): the iPhone. A tapped file fills the thread, with swipe, pinch and the native message bar under it. Checked in the Simulator, then by Luka on his phone, then the switch goes on. Opus 5.6 high.

Session title: Files 07 · iPhone
Section: 9 · Files

Before you start, ask Luka how the first days on the Mac went (the question tool, recommended option first). The versions and the before and after were left out of 06 because nobody had used the files yet. Build them only if he misses them, in a slice of their own.

Start from fresh `origin/main` in a worktree, on a branch named `feat/files-iphone`. Read ADR 0082 (decision 3), "Open, pick, point" and "The stage" in `docs/ideas/2026-12-22-files-in-the-thread/README.md`, and look at `chosen-phone.png` there. Then read `apps/web/src/features/files/useStage.ts`, `Stage.tsx` and `stage.ts`, `apps/web/src/components/OutputView.tsx`, `apps/web/src/hooks/useNativeSheet.ts` and `apps/web/src/components/composer/NativeComposerDock.tsx`.

1. Failing tests first, on pure functions: what a drag means (next file, close, pan, nothing), and the limits of a pinch.
2. In the iPhone app a tapped file opens on the stage over the thread, not in the old preview sheet. The native message bar stays under it, with its draft and the keyboard as they were.
3. Swipe left and right goes to the next file of the run, swipe down closes, pinch zooms a picture and a double tap goes back. A zoomed picture pans and does not change the file.
4. A swipe follows the finger from its first frame and can be turned around. Reduce Motion gets no travel.
5. The system's back swipe from the left edge still goes back, first out of the file.
6. The picture comes from the place it was tapped and goes back there, unless the thread moved.
7. An agent's HTML runs only after a tap, in the sandbox it has now. A swipe that starts on such a page must still reach the stage.
8. VoiceOver: the title and place are said on every change, there are buttons for next, previous and close, and the escape gesture closes.
9. Off is as after Files 01: `apps/web/test/filesOff.test.ts` passes with its fixture unchanged.
10. Check in the Simulator in light and dark, with large type and the keyboard open (`ops/qa/iphone-sim.mjs`, with a `--device` and `--derived` of your own). Then ask Luka to try it on his phone. The switch goes on after his yes.

What Files 06 left to build on:

- `App.tsx` turns the stage off with `!phoneDevice` in the call of `useStage`. That is the one line that keeps the old preview in the app.
- Under 1100 px `Stage` lies over the thread, inside the box between the title bar and the footer. The thread under it is `inert` and keeps its scroll place, so nothing has to be held there.
- `useStage` has the open file, the list, `step`, `close("escape" | "close")` and the way back to the wall. A gesture only calls these.
- `OutputView` is shared with the old preview. Change it for both or put it into `Stage`.
- `HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake --script ops/qa/scripts/files-stage-use.mjs --widths 390 --themes dark` checks the stage at a phone's width in under a minute with `QA_PART=box` or `QA_PART=slot`. Several can run at the same time.

Done when Luka has used it on his phone and the switch is on. Next step after merge: Files 08, pick and point.
