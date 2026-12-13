# Live review and phone

13 December 2026 · Claude · [ADR 0058](../../adr/0058-changes-review.md) · [Slice 1](measurement.md) · [Slice 2](slice-2.md) · [Slice 3](slice-3.md)

The review now follows the files by itself and holds still while someone reads. Tabs no longer poll every three seconds. On the phone a file can fill the screen, and every control is at least 44 pt on the glass. This is the last slice of the [plan](../../ideas/2026-12-12-changes-view-plan.md).

The real iPhone over Tailscale, VoiceOver and touch comfort are **not tested**. They need Luka and are listed at the end.

## Acceptance gate

```sh
node --no-warnings ops/qa/changes/reproduce.mjs
node --no-warnings ops/qa/changes/measure-live.mjs
node --no-warnings ops/qa/changes/measure-render.mjs 4
node --no-warnings ops/qa/changes/scroll-large.mjs
node --no-warnings ops/qa/changes/phone.mjs
node --no-warnings ops/qa/changes/soak.mjs
node ops/qa/iphone-sim.mjs
node ops/qa/checks.mjs
```

The [trace](slice-4.jsonl) holds timing and counts only.

| Gate | Result |
| --- | --- |
| Agreement | Seven scenarios, 7,763 badge and list pairs, 727 React commits and 8,343 frames. 0 inconsistencies, 0 folded body requests. Four generated edit histories end on independent Git truth |
| Warm capture, 25 files up to 1 MiB, p95 within 250 ms | Met with no room to spare: 246.5 ms. Four runs gave 188 to 246.5 ms |
| Settled edit visible within 500 ms | Met. p95 298 ms. One of 30 took 721 ms |
| First rows and disclosure within 100 ms | Met in single samples: 4 to 21 ms, also at a 4x slower CPU. Not a p95 |
| No diff work over 50 ms on the main thread | Met. No long task at 1x or 4x. Before: up to 1,915 ms |
| Scrolling a large file | 0 blank frames and 0 jumps in six views. Selection, an open comment and a saved comment survive |
| Long session, 200 and 460 edit cycles | Met after a fix. Listeners, nodes, captures and storage return to the start. Heap warms from 8.3 to 10.6 MiB, then stays level from cycle 300 to 460. After the last page closes: 0 watches, 0 captures, 0 bytes |
| Phone layout in Chrome, 320 to 2,200 px | 59 states with touch emulation, 0 problems. Every control at least 45.5 px |
| Away and back, in Chrome | 2 s and 10 s hidden, offline, and a silent stream: one request each, one watch, no false zero. The silent stream was noticed after 23.9 s |
| Phone in the iOS simulator | 19 of 19 UI tests pass, three of them new for Changes |
| Physical iPhone over Tailscale | **Not done** |

**Misses.** The 250 ms target was set for 25 files. Larger reviews are over it: 250 files 293 ms, 1,000 files 597 ms and 1,900 untracked files 564 ms at p95. The cost is Git reading every changed file, not the page.

## Measured cost

Mac mini, Apple M6, Node 22.23.5, Git 2.56.1, Chrome 159, loopback. 30 warm runs per row, nearest rank. No build or test ran beside them, but the hub, other sessions and a browser were open, at a load of about 3 to 5. Read the times as a Mac in normal use, not as a quiet one.

| Capture | Cold | p50 | p95 | Bytes sent |
| --- | --- | --- | --- | --- |
| 1 file | 535 ms | 178 ms | 188 ms | 1.6 KiB |
| 25 files up to 1 MiB | 456 ms | 187 ms | 246.5 ms | 11 KiB |
| 250 files | 531 ms | 259 ms | 293 ms | 93 KiB |
| 1,000 files | 791 ms | 542 ms | 597 ms | 367 KiB |
| One 1 MiB file | 436 ms | 183 ms | 194 ms | 1.7 KiB |
| 1,900 untracked files | 807 ms | 522 ms | 564 ms | 699 KiB |

An unchanged answer is a 304 with no body. A capture starts about 17 Git processes, 25 for 1,000 files.

| One visible tab, 30 s without edits | Before | Now |
| --- | --- | --- |
| Captures | 10 | 1 |
| Git processes | 160 | 16 |

A second tab or device on the same checkout adds no watch and no capture. An edit costs one capture.

| Rendering, 11,000 changed lines | Before | Now |
| --- | --- | --- |
| Longest task at 1x / 4x | 487 / 1,915 ms | none over 50 ms |
| DOM nodes | 143,682 | 4,428 |
| Heap | 41.3 MiB | 10.5 MiB |

The slice 3 costs did not grow: before a turn 183 / 209 ms, end of a turn 190 / 203 ms, all four comparisons 195 / 200 ms, a historical body 4.5 / 5.1 ms.

Ten pings to the iPhone over Tailscale took 6 to 124 ms, with one at 1.4 s. That is the network alone. No page was measured over it.

## How it works

[CheckoutWatch](../../../apps/server/src/checkoutWatch.ts) watches one folder and its own HEAD, refs and index. [LiveChanges](../../../apps/server/src/liveChanges.ts) shares it between tabs, and [the stream](../../../apps/server/src/changesStream.ts) only says that something may have moved. [ChangesFeed](../../../apps/web/src/utils/changesFeed.ts) then asks for the list with a plain request, and also on foreground, restore, reconnect and after 25 s of silence.

[useReadingHold](../../../apps/web/src/hooks/useReadingHold.ts) decides when someone is reading. [ReviewFileScreen](../../../apps/web/src/components/inspector/ReviewFileScreen.tsx) is the full-screen file. [reviewRows](../../../apps/web/src/utils/reviewRows.ts) cuts a file over 240 lines into blocks, and only the blocks near the screen are drawn.

## Found on the way

- **Diff lines could not be selected.** The app shell turns selection off and the review never turned it on, also before this slice. The probe that said a selection survives had compared nothing with nothing. Both are fixed.
- **Scrolling a large file undid itself.** Drawing a new block put the page back by one scroll step. The place is now kept against the content. 13 to 29 jumps in 250 frames became 0.
- **The review's tabs were drawn over the full-screen file** in the iPhone sheet. The UI test passed all the same, and only the screenshot showed it.
- **44 px was 42 pt.** iOS draws a half-height sheet at 96% of its size. Controls are now 46 px, which measures 45.2 pt on the glass.
- **A tapped line hid under its own toolbar, and the keyboard covered Add comment.** Both now stay in view.
- **The sheet dropped to half height** when a full-screen file closed. It keeps the height the reader chose.
- **A listener leaked** about once every four edit cycles. Fixed.
- **The app kept old renders alive**, about 4 KiB per cycle. Two memoized callbacks in `App` held each other's past renders, one of them new with the usage guards. 200 cycles passed the gate all the same, and only an 800-cycle run showed the straight line. Fixed, and [the soak](../../../ops/qa/changes/soak.mjs) now checks for a level heap in runs of 300 cycles or more. The timings above ran before this one change, as did the simulator tests.
- **One probe hung for 26 minutes** when Chrome stopped drawing, at the moment the Mac's display turned off. The cause is likely but not proven. That step was run again in full.

## Trade-offs and limits

- **One stream connection per visible tab.** HTTP/1.1 allows six per browser, so many visible windows on one hub can starve each other.
- **A stream that goes silent takes about 25 s to notice** while the page stays in front. Coming back to the page asks at once.
- **Nonstop writes keep the last complete list**, labelled as out of date. While files changed without a pause, all 12 attempted captures were refused in every fixture. The list catches up when the writes stop.
- **Find in page misses lines that are not drawn** in files over 240 lines. Lines over 4,000 characters are cut behind a button.
- **A far jump with the scrollbar shows one empty frame** before the lines arrive.
- **When the open file itself changed, the place is kept by row, not by line.**
- **Linux can fall back to polling** every five seconds. Only macOS was measured.
- **No badge on a thread without an editing turn**, also when its folder holds uncommitted files. The badge follows This thread, as decided. The count is on the Uncommitted tab.
- **No syntax highlighting and no library comparison.** The renderer met its targets, so ADR 0058 asks for neither.

## Checks only Luka can do

None of these has been done.

1. On the iPhone over Tailscale, leave Changes open and put the app in the background for 10 s, 60 s and 10 min while files change. The newest list should come back without a jump and without a false zero. The simulator did this for 10 s only and showed the edit after 1.3 s.
2. Read a review with VoiceOver: the scope, the counts, the held and out-of-date states, and "Updates available" spoken once.
3. Touch comfort: the rows, the line tools, the comment box and full screen, with one hand.
