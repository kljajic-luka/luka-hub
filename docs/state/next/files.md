Files 04 (ADR 0082): in the words. A file name in a reply is the file, and each file is drawn once under the first paragraph about it. Queue, last line and wall, behind the switch that is off. Every rule has a test, nothing moves on load. Opus 5.6 high. Kickoff below.

Session title: Files 04 · In the words
Section: 9 · Files

Start from fresh `origin/main` in a worktree. Read ADR 0082, "Where it appears" and "How it is built" (Web) in `docs/ideas/2026-12-22-files-in-the-thread/README.md`, open `mock.html` there (first tab), then `packages/core/src/runOutputs.ts`, `apps/web/src/utils/outputLinks.ts`, `apps/web/src/utils/outputCollections.ts`, `apps/web/src/components/RunOutputs.tsx`, `apps/web/src/components/Markdown.tsx`, `apps/web/src/features/files/Still.tsx` and their tests.

1. Failing tests first, one for each of the eight rules, on one pure function in `apps/web/src/features/files/`: the reply's text and the run's files in, a list of placements out. Cover the same name in two folders, a file named twice, a link in a list, table, quote and code block, a file that is missing, one that is not ready, and a reply of 106 files that keeps only some of them.
2. The file name: a tiny picture and the name, in the line. A full stop after it never wraps alone. A missing file is struck through with "File unavailable".
3. The figure: one large, two or three in a row, four or more in a strip that scrolls sideways. At most four drawn blocks. Its box has its final size before anything loads.
4. The queue: a list where every item is a Markdown file of the run. Number, title, Copy, and the next one is marked.
5. The last line, "All 106 files" with counts by kind, and the wall behind it, grouped by folder and kind. It asks `GET /api/outputs?runId=…`.
6. With the switch on these replace the cards of a finished reply. Off is as after Files 01, and a test proves it. `policy.filesInReply` in `/api/me` tells the page.
7. While the reply still streams, a name turns into its file only when its text is complete, and nothing above the reading position moves.
8. The turn instructions (`buildTurnAugmentation` in `apps/server/src/distill.ts`) ask agents to link a file in the sentence about it, keep its name for a new version, and not to list files again at the end. Only with the switch on.
9. Check at 390, 1024 and 1440 px in light and dark, with the keyboard and VoiceOver names. One compact before and after.

What Files 03 left to build on:

- `Still` (`apps/web/src/features/files/Still.tsx`) draws a file on a tile: the small copy of a picture, the poster of a design, or what stands in for it. It asks again for a poster that is not there yet. Use it for every tile; the viewer keeps the original.
- `getOutputStillUrl(output)` decides the URL. `/api/outputs/:id/still?v=` is cached for good once the copy is there. Before that a picture answers with its original and a design with 404.
- A record has `still` (`true`, `false` for never, not set for not yet) and `tint` (#rrggbb, not set for a see-through picture). Both can arrive after the reply was saved; reading the thread again fills them in.
- `width` and `height` are the upright size of a picture. A JPEG saved only at the end gets them with its small copy, so a figure can meet one without a size. A poster is always 1280 x 800 and has no size in its record.
- The old card shows a poster only with the switch on. Slice 09 removes that card.
- `HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake --script ops/qa/scripts/live-pictures.mjs --widths 1440 --themes dark` writes nine pictures and a design of 22 MB, and measures each from the write to the browser.

Done when every rule has a test and nothing moves when a picture loads. Next step after merge: Files 05, while it works.
