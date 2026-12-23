Files 08 (ADR 0082): pick and point. "Go with Lagoon" and a numbered pin on a picture go along with the next message, so every engine knows which file and which spot is meant. Opus 5.6 high.

Session title: Files 08 · Pick and point
Section: 9 · Files

Before you start, ask Luka how the files feel on his phone (the question tool, recommended option first). The versions and the before and after wait until he misses them, in a slice of their own.

Start from fresh `origin/main` in a worktree, on a branch named `feat/files-pick-point`. Read ADR 0082, "Open, pick, point", "The stage" and "The iPhone" in `docs/ideas/2026-12-22-files-in-the-thread/README.md`, and try "Pick" and "Point" in `mock.html` there. Then read how a message carries files today (ADR 0064, `docs/MAP.md`), and `useStage.ts`, `Stage.tsx`, `useTouch.ts` and `gesture.ts` in `apps/web/src/features/files/`.

1. Failing tests first, on pure functions: what a pick and a pin add to a message (file, version, spot in percent, note), and that a pin on a zoomed or moved picture is the same spot.
2. Pick, on designs and pictures: "Go with Lagoon" is a chip on the message box. One at a time, and it can be taken off.
3. Point: a numbered pin where he clicks, with a short note. Escape or a second click takes it off. On a touch screen a held finger sets it, because a tap, a drag and a double tap have a meaning already.
4. The message carries the file, its version, the spot in percent and a small crop around it. The crop is made from the kept version, never from a file that changed since.
5. The chips survive what the draft survives: another file, closing the stage, another thread and back, a reload. They leave with the message, also with one that waits in the queue.
6. The native message bar shows the same chips and can send with nothing else in it.
7. VoiceOver and the keyboard can pick and point too, without a pointer.
8. Off is as after Files 01: `apps/web/test/filesOff.test.ts` passes with its fixture unchanged.
9. One real message with a pin on Claude, Codex and Antigravity, each in a throwaway thread. Ask Luka before the three turns, since they use his subscriptions.

What Files 07 left to build on:

- `gesture.ts` decides what a finger means and `useTouch.ts` only does it. A new gesture starts with a test there.
- `Zoom` is the picture's scale and its way from the middle of the box, so a spot in percent can be worked out from it and `.file-picture`.
- `ops/qa/scripts/files-touch.mjs` checks real touch events in Chromium in about 20 seconds, and `node ops/qa/iphone-sim.mjs --files` in the app in about three minutes. Give it a `--device` and `--derived` of your own. The prompt `qa-files-touch` makes the fake Claude write the four files.

Done when a real message with a pin is understood on all three engines and the PR is merged. Next step after merge: Files 09, remove the old cards.
