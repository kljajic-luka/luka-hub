# Files in the thread

2026-12-22 · Claude Opus 5.6 with Luka · Decided in [ADR 0082](../../adr/0082-files-in-the-reply.md) · Slices 01 to 07 are built, 02 to 07 behind the switch

Open [mock.html](mock.html) in a browser. The first tab is the chosen design, the other three are the studies. "Play the turn" shows files arriving while the agent works. All files, names and numbers inside the mock are samples.

| Reply | While it works | Open on the Mac | Open on the iPhone |
|---|---|---|---|
| ![Reply with three pictures](chosen-mac.png) | ![Pictures during the run](chosen-running.png) | ![Stage beside the thread](chosen-stage.png) | ![Full screen with the message box](chosen-phone.png) |

## What was wrong before slice 01

Checked on 2026-12-22 in the code and on the run from Luka's screenshot, then reproduced in a scratch hub: none of nine kinds of link opened. Slice 01 fixed the first three rows. Slice 02 solved the fourth and slice 03 the fifth behind the switch, and the content route now answers range requests. The rest is still open.

| What Luka sees | Why |
|---|---|
| "50 files" for a handoff of 106 | `apps/server/src/outputs.ts` stops at `MAX_OUTPUT_FILES_PER_RUN` = 50, in alphabetical order, and says nothing |
| The page the reply opens with is missing | `Start-Here.html` sorts after the first 50. Four of the six files that reply links to are not indexed |
| File names in the reply do not open | An HTML link copies its path. A Markdown link goes to `/api/git/file`, which refuses every path with `.hub` in it, and all outputs live there |
| Nothing to look at during a long run | ADR 0076 allows previews only after the final index |
| Large pictures load at full size as small tiles | The tile uses the original file. There are no smaller copies |
| Clips are not playable | `.mp4` is an unknown type, and the content route reads the whole file and does not answer range requests, which Safari needs for video |

How many files a run makes, from the 62 runs so far that made any: one in 31 runs, two or three in 18, four to nine in 8, ten or more in 5. The small case is the normal case.

## When a file appears

| Moment | In the thread |
|---|---|
| The agent starts writing a file | A still outline in the right shape, its name, "Drawing" or "Writing" |
| The file is ready | The picture takes the outline's place. The newest one is the largest |
| The same file is written again | The picture changes in place. A dot is added for the earlier version |
| The run ends | The pictures move into the reply, under the words about them |
| The run is stopped or fails | Ready files stay. Outlines disappear |

**Ready** means: a regular file inside the run's own folder, the same size and time in two looks half a second apart, and it opens. A picture must decode. Until then the hub shows no content from it.

Slice 02 found that decoding proves nothing: the Mac's own reader fills missing pixels with gray and calls half a PNG fine. So the hub first checks what the format itself says about its end (`apps/server/src/runFiles/whole.ts`), and only then lets the reader open it.

## Where it appears

The rules run in this order, always with the same result for the same reply:

1. A link or a path in the reply that points to a file of this thread's runs becomes a file name with a tiny picture.
2. The file is drawn once, under the first paragraph that names it. One is large, two or three share the row, four or more become a strip that scrolls sideways.
3. A list where every item is a Markdown file of the run becomes a queue: number, title, Copy. After Copy the next one is marked.
4. A report that is alone shows its title and first lines. Otherwise a document is only its name.
5. Up to three pictures or designs that the reply never names are drawn at the end.
6. Everything else is in the last line: "All 106 files" with the counts by kind. It opens a wall grouped by folder and kind.
7. Visual evidence (`shots.json` and its captures, ADR 0076) is drawn only when the reply names it.
8. At most four drawn blocks per reply. After that, names only.

A full stop after a file name never wraps to the next line alone. A missing file keeps its name, struck through, with "File unavailable".

## Open, pick, point

- **Mac, 1100 px or wider:** the stage takes the right slot, at 58% of the thread area to start, resizable, its own saved width. If the inspector was open it comes back on close. The thread narrows and the clicked picture stays at the same height on screen.
- **Narrower, and the iPhone:** full size over the thread. Swipe or arrow keys go to the next file, pinch zooms, swipe down or Esc closes, back to the same place in the text.
- **The message box stays** in every case, with its draft.
- **Pick** (designs) puts "Go with Lagoon" on the next message. One pick at a time.
- **Point** puts a numbered pin on the picture. The message carries the file, its version, the spot in percent and a small crop around it, so every engine can use it.
- **Before and after:** when a picture has versions, dragging across it compares the first with the latest.
- Motion uses the hub's tokens (`--dur-slide`, sheets `--dur-sheet`), and none with Reduce Motion or from the keyboard. The mock's 420 ms is longer than the hub allows.

## How it is built

**Server.** `run_outputs` gets nullable columns for version, content hash, width, height and tint, and a unique index on run and path. `kind` has a CHECK in the table, so clips keep `kind = 'file'` and are recognised by their type. That avoids rebuilding the table. A small `run_output_versions` table and copy-on-write copies in the run's folder keep up to five earlier versions. The browser is always served such a copy, also for the newest version, so nobody sees a file while it is written again.

**Live.** The `outputs` event stays a full snapshot per run, so a reconnect needs nothing new. Each record says `making` or `ready` and its version. A ready file already has its final id.

**Large replies.** Built in slice 01 (`packages/core/src/runOutputs.ts`): above 50 files the message stores the files it draws and the total, not 106 records with preview text. The wall asks `GET /api/outputs?runId=…`.

**Content route.** Streams, answers range requests, and every URL carries the version. A version never changes, so it is cached for good.

**Still pictures.** Built in slice 03 (`apps/server/src/runFiles/stills.ts`). Each version of a picture gets a copy of at most 150 KB, and each HTML design a poster, both from the hub's own copy and beside the run: two pictures at once, one poster at a time, 10 seconds at most. The original stays the answer until the copy is there. When a poster fails, the tile shows the title.

Measured on 2026-12-22 with a design of 22.8 MB, one renderer at a time:

| Renderer | Time | Memory | Offline |
|---|---|---|---|
| Installed Chrome, in the Mac's sandbox | 1.2 s | about 1.1 GB, shared parts counted twice | Yes. Without that sandbox a WebRTC packet left |
| WebKit's `WKWebView` | 1.0 s | 0.4 GB | No. It draws in helper processes outside the sandbox: a navigation, a connection and a WebRTC packet left |
| WebKit's older `WebView` | 0.9 s | 0.4 GB | **Yes.** One process, so the sandbox holds for the page too |

The older `WebView` is chosen: nothing to install, one process with hard limits, and it drew grid, `:has`, container queries, filters, canvas and WebGL like Chrome. It flattens perspective a little. Apple calls it deprecated. When a macOS drops it, designs show their title until another renderer is chosen, and Chrome in the sandbox is the measured second choice.

In a run of 100 pictures of 3 MB the files are ready as fast as without small copies (median 2.1 s), the last copy is there 3.6 s after the last file, and a tile loads 132 KB instead of 3.1 MB.

**Web.** Slice 04 built `apps/web/src/features/files/`. One pure function (`placement.ts`) turns the reply's text and the run's files into a list of placements, with tests for every rule above. The figure, the file name, the queue, the wall and the stage only draw that list. `OutputCard`, `RunOutputs` and `OutputPreviewModal` go in the last slice.

What slice 04 settled where the rules left room: a figure never splits a list, a table or a quote, it goes under the whole block. A file named in a heading is drawn under the words after it. A file of an earlier run is a name and is not drawn again. A bare name in code counts only when one file of the run has it. A queue needs two items and is one of the four drawn blocks. While the reply streams there are only names, and the figures come at its end.

**While it works.** Slice 05 added the row of a running reply. The live snapshot says in which order the files started, one pure function (`liveRow.ts`) turns it into at most 13 boxes, and `flight.ts` moves the pictures to their places at the end.

What slice 05 settled: the text is no input of the row, so naming a file changes nothing there. The row shows the first 12 pictures and designs. Everything else is one box with the counts, where the first such file started. The strip never scrolls by itself. A file that is deleted closes its gap. At the end a reader who follows keeps the last words at the same height, not the bottom edge, and blank room fills what the thread lost. A failed run is stored without its words, so its files take their places twice: the focus goes along, and a motion under way ends at once.

**The stage.** Slice 06 put it into the one right slot (`InspectorShell.tsx`), and in a window under 1100 px over the thread, between the title bar and the message box. `stage.ts` has the rules, `useStage.ts` keeps the open file and the keys, and `useThreadScrollLock.ts#holdInPlace` keeps the clicked picture at its height while every line above it gets another length.

What slice 06 settled: the order is the reply's own, first the files it names, then the others, and it does not start over at the end. Below 800 px for the thread and the file together each gets half, and there is no edge to drag. Escape goes back one step (a question, the file, the wall it came from), also from the message box, where it closes the file before it stops a run. Close goes back to the thread. Going to a design with the arrow keys counts as opening it, so its page runs then, in the same sandbox. The inspector stays loaded under an open file, so a comment typed there is kept. Asking for the inspector closes the file. The iPhone app kept the old preview until slice 07.

**The iPhone.** Slice 07 put fingers on the same stage. `gesture.ts` says what a drag means and where a pinch stops, `useTouch.ts` moves the page under the finger without a render, `Swipe.tsx` draws the file with its neighbours, and `travel.ts` takes the picture from its place and back. It is for every touch screen, also a phone's browser.

What slice 07 settled: a drag keeps its meaning until the finger is up, and letting go looks at where it would come to rest, so a turn back is a turn back. A finger can catch the files on their way. A long line of code scrolls by itself and does not change the file. A double tap on a whole picture goes closer. The tap that opens a design runs it. One that a swipe brings shows its poster until it is tapped, also when it ran before. A finger that starts on a running page never reaches the hub, so the hub adds a small script to that page (`touchScript.ts`, only with `?touch`), which reports a drag the page has no use for. The page gets no new right. The page tells the app that a file is open. Then the app's own back swipe waits, the page follows the finger from the edge, and VoiceOver's escape leaves the file. That part needs a new build of the app. With an older build the edge swipe leaves the thread as before. With very large type the line under the name stays one line, and with the keyboard up too there is only room for the name and Close.

Left out on purpose, because nobody had used the files yet (Luka, 2026-12-23): the dots for earlier versions and the before and after. They wait until he has used the stage. No route lists the versions yet.

**Pick and point.** Slice 08 lets an open file go along with the next message. A mark is a choice, not text in the box: the browser sends file, version, spot and note, and the server writes the lines for the engine (`packages/core/src/fileMarks.ts`) and cuts the crop from the version he saw (`apps/server/src/runFiles/marks.ts`). His own words stay as he wrote them.

What slice 08 settled: a click sets a point, and on a touch screen a finger held for 450 ms. The Point button does it without a pointer, in the middle, and two sliders move it. A point can be dragged. Escape takes a point without a note off at once. With a note it closes the note first, and a second Escape takes the point off. A point belongs to the version it was set on, so a new version does not show it, but the chip stays. At most eight points go with one message. They are kept per thread on the device where he set them. An engine that takes pictures gets the crop as a picture, the others get its path. Pictures and designs have Download and Copy under More now, to make room for the two buttons. A design can be picked, but not pointed at, because a click there belongs to the running page.

**Agents.** `buildTurnAugmentation` (`apps/server/src/distill.ts`) adds: link a file in the sentence about it, keep the same name for a new version, don't list files again at the end.

## Slices

One pull request each. Slices 02 to 08 sit behind one switch, `filesInReply`, off until slice 07 is merged (on in Luka's hub since 2026-12-23). Suggested for all: Opus 5.6, high effort (storage, live data and native interactions).

| # | Slice | Done when | Stop here if |
|---|---|---|---|
| 01 | **Every file opens.** Links in a reply open the run's own files. No silent cap, root files first, real totals | Built 2026-12-22. The 106-file run shows 106, and all six links open. No switch: this is a fix | |
| 02 | **Ready during the run.** Ready check, versions in place, streaming content route | Built 2026-12-22, switch off. A picture reaches the browser within 2 s of being written, and a half-written file never does | |
| 03 | **Still pictures.** Small copies, HTML posters, size and tint | Built 2026-12-22, switch off. A 22 MB design has a poster, a 3 MB picture loads as under 150 KB | No renderer passes offline: designs show their title instead |
| 04 | **In the words.** Placement rules, file names, figures, queue, the last line and the wall | Built 2026-12-22, switch off. Every rule has a test, and nothing moves when a picture loads ([before and after](slice-04-before-after.png)) | |
| 05 | **While it works.** The growing row, and the move into the reply | Built 2026-12-22, switch off. No box moves, no file is in two places in any frame, and a reconnect, a reload, a second window, a stop and a failure end with the same page | |
| 06 | **The stage.** Right slot, kept place, arrow keys. Versions and before and after wait until it is used | Built 2026-12-23, switch off. The clicked picture moves 0 px on open, on resize and on close, and the draft is untouched | |
| 07 | **iPhone.** Full size, swipe, pinch, the native message bar | Built 2026-12-23, checked in the Simulator in light and dark, with very large type, Reduce Motion and the keyboard open. Luka tries it on his phone | |
| 08 | **Pick and point.** Chips and pins on the next message | Built 2026-12-23, checked in the browser and the Simulator with a stand-in engine. Still open: one real message with a pin on Claude, Codex and Antigravity (`ops/qa/rehearsals/files-point.mjs`), when Luka says so | |
| 09 | **Remove the old cards.** Old components, the switch, and the old rows in `docs/ui-spec.md` | The three old components are gone | Luka went back to the old cards in the first week |

Use 01 to 06 in the live hub for a few days before the versions and the before and after are built. If Luka rarely opens a file because the reply already shows enough, they are not needed.
