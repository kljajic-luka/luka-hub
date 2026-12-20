# 0058. One comparison for the Changes badge and review

Accepted product decisions, 2026-12-12. Luka approved the [plan](../ideas/2026-12-12-changes-view-plan.md). Codex measured slice 1 and built slice 2. Claude built slice 3, thread and turn history with its storage, and slice 4, live review and phone ([PR 225](https://github.com/kljajic-luka/luka-hub/pull/225), 2026-12-13). All four slices are built (see below).

## Why

A real Hub showed one changed file above “No changes” after a commit and during a switch between worktrees. Staging and untracked files also produced conflicting numbers on a stationary checkout. See the [four traces and measurements](../research/2026-12-12-ux-changes-view/measurement.md).

## Decisions

The plan governs all fourteen decisions, including 6a and 6b. This record amends only the opening scope in [ADR 0048 decision 15](0048-premium-craft-redesign.md).

1. Clicking the badge opens the same scope, checkout and revision with the exact rows and signed totals. Publish the views together. Count each net path once, pair renames globally, include eligible new files and label nonnumeric rows. Staging has a separate tappable notice even at zero net. A failure cannot become an empty success.
2. **This thread** becomes the default when thread history ships. Keep **Uncommitted** and its matching count beside it. The badge follows selection. Start Uncommitted in the thread checkout and allow one tap to Main folder. Keep Last turn and Branch in More. Preserve the current behavior through measurement. No silent checkout fallback.
3. Capture actual files before the first editing turn and each later turn, and at completion. Include manual and shell edits. Preserve the thread across commits and engine switches. Serialize Hub writers per checkout, explain waits and allow independent checkouts. On ambiguous base movement hold the trusted revision and offer preview or a fresh start.
4. Keep visible checkouts current with shared watching, Hub events and reconciliation after interruption. Pin the reader’s revision and position until “Updates available” is accepted. Start folded, load exact hunks on demand and keep the existing renderer. On iPhone use inline expansion and optional full-screen Previous and Next. Preserve the plan’s accessibility requirements.
5. Preserve batched review comments across scopes. Validate exact live Uncommitted inputs under lock for Stage, Unstage, Revert and eight-second Undo. Existing write restrictions stand. Defer AI grouping until repeated real reviews show navigation difficulty.
6. Retain active starts, in-flight boundaries, last completed pair, latest trusted comparison and open reviews. Collect obsolete copies, release on deletion and expire archived copies after seven days. Keep handoff retention separate. Honor exclusions, storage pressure and explicit unavailable states.

## Measurement gate

Both candidates met the 25-file capture target. Recommend private frozen trees for the next isolated implementation because an open review retained its original body through rewrites and collection. Live checks rejected the stale read but could no longer supply it. This recommendation authorizes no persistent store or UI change. Prove the storage bound, pin recovery, isolation and end-to-end interaction in their delivery slices before enabling them.

## Thread and turn history (slice 3)

Built and enabled after the proofs in [slice 3](../research/2026-12-12-ux-changes-view/slice-3.md). These are engineering choices inside the decisions above.

- **One publication per thread** carries all comparisons from one capture. Branch joins it while someone looks at it. The main folder has its own publication and replaces only Uncommitted.
- **A boundary is a full private manifest** of the folder, taken inside the writer slot right before and right after an editing run. Agent events are never a source of counts.
- **A folder is its device and inode**, so any path to it shares one first-come queue. Runs wait and say for whom. Clicks on Git actions are refused at once with the reason. User commands wait but do not hold the slot.
- **Trusted movement** is a HEAD the thread already had, or an unbroken reflog of commits, amends and reverts since the last trusted capture. A clean start can also follow a leading fast-forward of main recorded in the checkout’s reflog. Verify ancestry and compare against the incoming tree to exclude its commits from This thread and Last turn. Keep the original start and repeat the proof on each capture. Everything else holds and offers Preview and Start fresh. An empty held snapshot shows the warning and labelled preview without claiming zero changes.
- **At most four captures per thread**: start, latest trusted, last turn, turn in flight. 512 MiB in `.hub/changes`, 64 MiB reserved before a boundary. When it is full a boundary is refused with the reason and the run goes ahead. Protected captures are never evicted.
- **A file that may not be read closes only its own row** (amended 2026-12-13, see the end).
- **Unavailable is a state, not a fallback.** Threads from before this slice, uncapturable starts and expired copies offer Track from now. A past turn without saved lines says so and never opens current files in its place.

## Live review and phone (slice 4)

Built after the measurements in [slice 4](../research/2026-12-12-ux-changes-view/slice-4.md). These too are engineering choices inside the decisions above.

- **One watch per visible checkout**, shared by every tab and device. It covers the folder and the worktree's own HEAD, refs and index, and skips object churn and ignored output. It only says that something may have moved. Numbers always come from a capture, so a late or extra event costs one capture and is never a wrong count.
- **A watch must prove itself.** On macOS, Node restarts its shared event stream when a watch is added or closed, and events in that gap are lost. A private canary file proves delivery before a watch counts, one audit capture a minute catches the rest, and a checkout that cannot be watched is polled every five seconds. Nobody looking means no watch and no capture.
- **The stream says when, a plain request says what.** `GET /api/git/changes` is the only source of content. The page asks it again on foreground, restore, reconnect and after 25 seconds without a sign of life from the stream. Triggers within a second count as one. The last complete list stays on screen until the answer arrives, so catching up never shows a zero.
- **Reading pins one publication.** An open row, a scrolled list, selected text, a comment or a finger on the screen holds the badge, list, counts and lines together. “Updates available” applies the newest complete publication once its lines are loaded and returns to the same row, or to the nearest one that survives.
- **Pages hold captures, time does not.** A page renews what it shows and lets go on close. In the background it asks once for 15 minutes. When the pool is full, background pages give way first.
- **Same renderer, fewer lines.** A file over 240 lines draws only the blocks near the screen. The renderer then met its targets, so there was no library comparison and no migration.
- **Phone.** Files open in place, and from there over the whole screen with Previous and Next in list order. Controls in the review are 46 CSS pixels because iOS draws a half-height sheet at 96% of its size, which makes 44 pt on the glass. A tapped line gets a toolbar instead of a hover button.
- **The badge still follows the selected comparison.** A thread without an editing turn has an empty This thread, so it has no badge, also when its folder holds uncommitted files. Their count is on the Uncommitted tab.

## Amended 2026-12-13: a blocked file marks only itself

Until now one changed `.env.example`, or one file over 10 MiB, made the whole comparison unavailable, and a turn that started that way had no boundary. Luka chose on a question card: mark only that file, every other file shows normally. This replaces the block-everything rule for these two cases, in This thread, Last turn, Uncommitted and Branch.

- **The row.** Path, kind of change and a plain label, "Protected" or "Too large". No line counts, no lines, no Git actions. An open row says why.
- **Protected files stay unread.** The hub never opens, hashes, stores, logs or sends their contents, on disk, in the index or in a commit. A row comes from `git status` and file metadata alone. The list of protected names did not change and goes by path: a file renamed away from a protected name is an ordinary new file, and the two are never paired as a rename.
- **No claim without proof.** Git names the index entry a file differs from, equal metadata proves that nothing changed, and another size proves that something did. Between those the row says "May have changed" (a "?" for the kind).
- **Too large** means over 10 MiB on either side, or no room in the 32 MiB that one comparison may copy. The room is given out in path order, so the same files give the same marks. Copies that an earlier capture holds need no room, so a marked file in a commit can show its lines in the next capture.
- **Totals say "partial"** in the badge, the Session card, the commit drawer, the run footer and for screen readers. When nothing was counted they say "not counted" instead of +0 −0.
- **The commit drawer names these files**, because Commit takes every change and the list no longer stops it.
- **The older Git readers follow the same names** (sidebar and worktree status, the diff at `/api/git/diff`). The rule is `apps/server/src/protectedPaths.ts`, and a test keeps it equal to the one in `freeze.py`. There a protected file has unknown counts and no body, an untracked link is never followed, and a rename with a protected name on either side stays unread.
- **The handoff patch and the auto-run review follow them too.** No protected lines go to the next engine or to a reviewer. In a handoff the file keeps a row with unknown counts and a one-line note in the patch. Git is not pointed at a protected file in the folder: a change is judged from its size and time. The patch comes from Git's plumbing, because porcelain `git diff` refreshes the whole index. Telling a rename means reading both files, so while a protected name appears or disappears, other files that disappeared or appeared are named and not shown (Luka kept this rule on 2026-12-13, over a narrower one). An auto-run change with a protected name gets no review and waits for Luka. Not covered: Git keeps no trace of a copy, or of a rename of an untracked protected file, and output an agent printed itself is still kept as evidence.
- **Still refused as a whole:** more than 2,048 paths, symlinks, conflicts, filters, a changed file that Git ignores, and unsupported Git configuration.

## Amended 2026-12-20: explicit current file and phone full-screen review (ADR 0075 F49, F50)

- **F49 (missing historic diff):** A past turn without saved lines stays separate from live state and never substitutes another revision or thread. When the file exists in the current checkout, the card offers an explicit **Open current file in `<checkout>`** (following a rename explicitly, blocking `Protected` and `Too large`, and allowing clean Markdown reads through the protected-path-checked file endpoint). When the file has no current changes, the card says so plainly without a dead button to an empty list. Opening a current file carries a dismissible notice marking it separate from saved turn history.
- **F50 (iPhone full-screen entry):** On iPhone (`fullScreen`), tapping a file row or jumping from a reply opens `ReviewFileScreen` straight to full height, scrolled once to the first added or removed line (never fighting user scroll), with Previous, Next, Viewed, and exact return to the opener row (or nearest surviving row after live updates). Inline expansion stays on Mac.
