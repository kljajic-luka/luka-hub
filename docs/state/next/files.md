Files 02 (ADR 0082): a file is there as soon as it is ready. A picture reaches the browser within 2 s of being written, a half-written one never does. Storage, live data and the content route, behind a switch that is off. Opus 5.6 high. Kickoff below.

Session title: Files 02 · Ready during the run
Section: 9 · Files

Start from fresh `origin/main` in a worktree. Read ADR 0082, "When a file appears" and "How it is built" in `docs/ideas/2026-12-22-files-in-the-thread/README.md`, `apps/server/src/outputs.ts` (`trackRunOutputs`, `indexRunOutputs`), `apps/server/src/modules/attachments/outputRoutes.ts`, `packages/core/src/runOutputs.ts`, `apps/server/src/modules/turns/finalize.ts`, `apps/server/src/runs.ts` and their tests.

1. Switch: `filesInReply`, off until slice 07 is merged. The server needs it as well as the page, because a ready file is saved during the run. With it off, everything behaves as after Files 01. A test proves that.
2. Failing tests first: a picture written in two halves with a pause, a file that keeps growing, a file replaced under the same name, a link and a folder swapped for a link during the run.
3. Ready means: a regular file inside the run's own folder, the same size and time in two looks half a second apart, and it opens. A picture must decode, through the isolated reader in `apps/server/src/attachments/images.ts`. Until then only the name goes out, never content.
4. Storage: nullable columns on `run_outputs` for version, content hash, width, height and tint, and a unique index on run and path. The live database had no duplicate rows on 2026-12-22; the migration still has to survive one. New code goes in `apps/server/src/infra/db/`: `db.ts` is at its line limit.
5. A ready file gets its final id during the run, and the final index keeps that id instead of adding a second row. A run that is stopped or fails keeps its ready files.
6. Versions: the same path written again is a new version of the same record. A small `run_output_versions` table and copies in the run's folder keep up to five earlier ones. The copies never show up as outputs. Deleting a file deletes its versions.
7. Content route: stream instead of reading the whole file, answer range requests, and put the version in every URL. Today a picture is cached for an hour by id, so an update in place would show the old one.
8. The `outputs` event stays a full snapshot per run. Each record says `making` or `ready` and its version. Measure from the write to the picture in the browser, and the cost of the looks with 500 files.

What Files 01 left to build on:

- `replyOutputs` decides what a message stores: up to 50 files as they are, more than that as the drawn ones plus `outputTotals` (saved and found). The page loads the rest with `GET /api/outputs?runId=…`, and one file with `&path=…`.
- The hub saves at most 500 files per run. During a run the event names only the first 50 and the total.
- A link in a reply opens a saved record of the same thread, or says why not (`apps/web/src/utils/outputLinks.ts`). With ready files it can open them during the run too: today it says "This file opens when the run is done."
- Clips, PDFs and packages keep `kind = 'file'` and go out as plain bytes, because the iPhone app would leave the hub for a type it can show and has no downloads. Keep that until a viewer exists.
- `node ops/qa/shots.mjs --claude-fake --script ops/qa/scripts/reply-files.mjs --widths 1440,390` sends a run of 106 files and opens nine kinds of link. The fake Claude takes `qa-reply-files <number>`.

Done when a picture reaches the browser within 2 s of being written and a half-written file never does. Stop if the ready check shows even one broken picture. Next step after merge: Files 03, still pictures.
