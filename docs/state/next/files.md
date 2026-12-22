Files 03 (ADR 0082): still pictures. Small copies, a poster for an HTML design, size and tint, behind the switch that is off. A 22 MB design has a poster, a 3 MB picture loads as under 150 KB. Opus 5.6 high. Kickoff below.

Session title: Files 03 · Still pictures
Section: 9 · Files

Start from fresh `origin/main` in a worktree. Read ADR 0082, "How it is built" (Still pictures) in `docs/ideas/2026-12-22-files-in-the-thread/README.md`, `apps/server/src/runFiles/service.ts`, `apps/server/src/runFiles/copies.ts`, `apps/server/src/infra/db/runOutputs.ts`, `apps/server/src/attachments/images.ts`, `apps/server/src/modules/attachments/outputRoutes.ts` and their tests.

1. Measure first, before any code: the Mac's own WebKit against the installed Chrome as the renderer of an HTML poster, on a 22 MB file, offline, one at a time, 10 seconds at most. Note time, memory and whether anything can reach the network or another file. Stop if neither passes offline: designs then show their title, and the rest of the slice stays.
2. Failing tests first: a page that asks the network, reads a local file, never finishes loading, or opens a dialog; a picture that is huge, on its side, or see-through; a poster for a version that is replaced while it is made.
3. Small copies: a picture gets a still copy of at most 150 KB from the isolated reader, made from the hub's copy of the version, never from the run's own file. It must not delay "ready": the original stays the answer until the still copy is there.
4. Posters: the same for HTML designs, through the renderer of step 1. When it fails, the tile shows the title.
5. Size and tint: `width` and `height` are filled for pictures that became ready during the run. A JPEG that is saved only at the end has neither yet, because its header does not say which way is up. `tint` is a column that is always null.
6. Route: the still copy of a version has its own URL with the version in it, cached for good. Tiles use it, the viewer keeps the original.
7. Still copies go away with their version. Deleting a file deletes them all.
8. Measure what a tile loads, the time from the write to the tile, and the cost for a run of 100 pictures.

What Files 02 left to build on:

- The switch `filesInReply` is `HUB_FILES_IN_REPLY=on`, off by default, and `/api/me` tells the page (`policy.filesInReply`). A test proves that off is as after Files 01.
- `createRunFiles` is the one way in: `track` during the run, `index` at its end, `copyOf` for the content route. Every version is a copy in `.hub/runs/<run>/versions/<output>/<n>`, up to five earlier ones. The browser never gets the run's own file when there is a copy.
- The system's picture reader is no proof that a file is whole: it accepts half a PNG and one with a hole. `apps/server/src/runFiles/whole.ts` decides that from the format first. Keep that order.
- Records in the `outputs` event have `state` (`making` or `ready`) and `version`. Totals of a run that still works have `live`. The page builds every URL with `getOutputContentUrl(output)`.
- The page still draws the old cards. While nothing is ready they say "Previews after the run", which is wrong with the switch on. The row of slice 05 replaces them.
- `HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake --script ops/qa/scripts/live-pictures.mjs --widths 1440 --themes dark` writes 18 pictures the slow ways and measures each one from the write to the browser.

Done when a 22 MB design has a poster and a 3 MB picture loads as under 150 KB. Next step after merge: Files 04, in the words.
