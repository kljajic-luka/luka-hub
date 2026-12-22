Files 01 (ADR 0082): every file in a reply opens. Links reach the run's own outputs, the silent cap of 50 goes and totals are real. A fix, before any new design. Opus 5.6 high. Kickoff below.

Session title: Files 01 · Every file opens
Section: 9 · Files

Start from fresh `origin/main` in a worktree. Read ADR 0082, "What is wrong today" and "How it is built" in `docs/ideas/2026-12-22-files-in-the-thread/README.md`, `apps/server/src/outputs.ts`, `apps/server/src/modules/attachments/outputRoutes.ts`, `apps/web/src/components/Markdown.tsx`, `apps/web/src/features/changes-inspector/useWorkspaceFiles.ts` and their tests.

1. Reproduce first, in a scratch hub: a reply that links to an HTML, a Markdown and a picture file in its own `outputs` folder. Write the failing tests.
2. A link or path to `.hub/runs/<run>/outputs/<path>` opens that output in the existing viewer. Match it to a saved record of this thread by run and path. Never open a path that has no record, and leave `/api/git/file` as strict as it is.
3. Replace the limit of 50. Files at the top of the folder come first, then folder by folder, names in natural order (2 before 10). Keep a safety limit of 500 and record the real total, so the card says "500 of 2,310 files" when it applies. Skip `node_modules` and links.
4. The message keeps the files it shows and the total. The rest load from `GET /api/outputs?runId=…`. Measure the message size before and after with 106 files.
5. Recognise `.mp4`, `.mov`, `.webm`, `.pdf` and `.zip` by type. `kind` has a CHECK in the table, so keep `file` and use the type.
6. The runs from before stay as they are. Say in the pull request whether indexing them again is worth a slice.
7. Safety: a link out of the folder, a replaced folder, a hidden name and another thread's run stay closed. Test each.

Done when a copy of a 106-file run shows 106 files and every link in its reply opens, on the Mac and at 390 px. Next step after merge: Files 02, ready during the run.
