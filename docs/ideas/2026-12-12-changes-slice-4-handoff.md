# Changes slice 4: handoff

> **Superseded.** Slice 4 was finished and merged on 2026-12-13 as [PR 225](https://github.com/kljajic-luka/luka-hub/pull/225). Read [slice 4](../research/2026-12-12-ux-changes-view/slice-4.md) and [ADR 0058](../adr/0058-changes-review.md) instead. The text below is the state at the pause, kept for the record.

12 December 2026. Stopped early because the 5-hour usage limit was close. The code is written and committed on `feat/changes-s4`. There is no PR yet. The full checks have not run on the final code, and the docs are not written.

Scope and gate: [kickoff](2026-12-12-changes-slice-4-kickoff.md). Decisions: [ADR 0058](../adr/0058-changes-review.md).

## Built

- One shared watch per visible checkout, with a change stream, an audit capture once a minute, and no captures when nobody looks (`apps/server/src/checkoutWatch.ts`, `liveChanges.ts`, `changesStream.ts`).
- Resume by a plain request, a 25 s stall watchdog, and no false zero (`apps/web/src/utils/changesFeed.ts`, `followChanges` in `api.ts`).
- Pinned reading with "Updates available" (`useReadingHold.ts`, `ChangesReview.tsx`).
- Full-screen file view, touch line tools, spoken labels (`ReviewFileScreen.tsx`, `ReviewLines.tsx`, `reviewRows.ts`).
- Large files draw only the lines near the screen.

## Checked

| Check | Result |
| --- | --- |
| `reproduce.mjs live` | 0 inconsistencies, four generated histories converge. Ran before the last layout and listener commit |
| `reproduce.mjs`, the six older scenarios | Passed before the change that handles writes during a capture |
| `phone.mjs` (Chrome touch emulation, 320, 390, 430, 1440, 2200 px) | 59 states, no problems |
| New unit and route tests | `changesConnection` 4, `reviewRows` and `changesRoutes` 11, all pass |
| Capture, 25 files up to 1 MiB, warm | p50 186, p95 215 ms. Other runs had p95 188 and 236. Target 250 |
| Edit to visible frame, 25 files | 277 / 297 ms. Target 500 |
| Capture, 250 / 1,000 files / 1,900 untracked, p95 | 314 / 601 / 552 ms, over 250. The target was set for 25 files |
| Main thread | No long task at 1x or 4x CPU slowdown. Before: up to 1,915 ms |
| 200 edit cycles | First run leaked about one listener every four cycles. Fixed. The rerun stayed at 303, heap 8 to 10.3 MiB, storage back to 92 KiB. I stopped the rerun before its last line, so 0 watches and 0 captures after the last page closes is proven only by the first run |
| Tailscale to the iPhone, 10 pings | 6 to 124 ms, one at 1.4 s |

## Not done

1. The simulator tests fail. `ChangesUITests.swift` builds and runs, and all three tests stop at the same first step: "no Changes badge" (line 36). Nothing after that step has been checked in the real app. Likely cause, not confirmed: the test looks for "uncommitted" in the badge's label, but the review opens on This thread, so the label starts with "Review changes. This thread". Try matching "Review changes", then choose Uncommitted in the list. If the badge is really missing, it is a product bug. `iphone-sim.mjs` now gives the two sample threads their own worktrees for every UI test, so the older UI tests need a run too.
2. The full `npm test`, craft and `checks.mjs` on the final code.
3. The full `reproduce.mjs`, `measure-history.mjs` and `measure-review.mjs` on the final code.
4. Scrolling through a windowed large file: no blank lines, and selection and comments survive.
5. `docs/research/2026-12-12-ux-changes-view/slice-4.md` and `slice-4.jsonl`, ledger rows CV10 to CV14, the slice 4 section in ADR 0058, `STATE.md`.
6. The PR, the merge and the check that it is merged.

## Trade-offs to record in slice-4.md

- One stream connection per visible tab. HTTP/1.1 allows six per browser.
- A silent stalled stream takes about 25 s to notice in the foreground. Coming back to the page asks at once.
- Nonstop writes keep the last complete list, labelled stale.
- Find in page misses lines that are not drawn in files over 240 lines. Lines over 4,000 characters are cut behind a button.
- When the open file itself changed, the place is kept by row, not by line.
- Linux can fall back to polling.

## Checks only Luka can do

On the iPhone over Tailscale: background for 10 s, 60 s and 10 min and look for the newest list without a jump or a false zero. VoiceOver. Touch comfort of the rows, the line tools and full screen. None of these has been done.

## Kickoff prompt

```text
Continue Changes slice 4 in the existing worktree /Users/luka/projects/luka-ai-hub/.claude/worktrees/jolly-liskov-8d1fcb, branch feat/changes-s4. Read docs/ideas/2026-12-12-changes-slice-4-handoff.md and the kickoff it links. The code is written: do not rebuild it. Finish the "Not done" list in order, starting with: node ops/qa/iphone-sim.mjs --only ChangesUITests, then every UI test. Raw numbers are in "/Users/luka/Library/Application Support/Claude/side-session-notes/local_5d60f49d-071a-4f28-8302-b58c1caac518/slice-4-evidence". Merge origin/main before the last checks. Report each miss as a miss, and list the phone checks only Luka can do without claiming them.
```
