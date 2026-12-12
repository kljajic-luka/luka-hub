# Kickoff: Changes slice 4, live review and phone

12 December 2026 · Claude · after slice 3. Plan: [Changes view](2026-12-12-changes-view-plan.md). Decisions: [ADR 0058](../adr/0058-changes-review.md). Paste the block below into a fresh session.

```text
Work in kljajic-luka/luka-hub. Start from the latest origin/main, which includes Changes slice 3 (feat/changes-s3), in a new isolated worktree.

Read AGENTS.md, docs/LESSONS.md, STATE.md, docs/ideas/2026-12-12-changes-view-plan.md, ADR 0058 including its "Thread and turn history (slice 3)" section, ADR 0048 decision 15, and the ledger, measurement.md, slice-2.md and slice-3.md in docs/research/2026-12-12-ux-changes-view/. Read the actual code before planning: apps/web/src/hooks/useChanges.ts, apps/web/src/utils/changesReview.ts, apps/web/src/components/inspector/ChangesReview.tsx, the badge and openChanges in apps/web/src/App.tsx, apps/server/src/uncommitted.ts, changeHistory.ts, editingTurns.ts, writers.ts, and the git_dirty and stream reconnect code.

All product decisions are approved. Preserve them. Do not reopen settled choices unless implementation evidence reveals a genuine blocker.

What exists:
- Slice 1 reproduced four badge and list contradictions and measured both capture designs. Private frozen trees won because an open review keeps its original bodies.
- Slice 2 shipped one Uncommitted publication, folded rows, lazy exact bodies, separate staging, guarded hunk actions, eight-second Undo, batched comments and Viewed.
- Slice 3 shipped This thread (default), Uncommitted with its own count, Last turn and Branch under More, the Main folder switch, held states with Preview and Start fresh, Track from now, one hub writer per folder, and bounded private history. One publication from GET /api/git/changes carries every scope. The client checks each comparison's totals and drops late answers by request, generation and revision.
- Cost today, Mac mini M6, 2,287 tracked files: a boundary about 200 ms p50 and 234 to 277 ms p95. All comparisons 206 to 465 ms p50 and 215 to 572 ms p95, the high end on a busy Mac. First list frame 7 to 17 ms after a badge click. Cold 15-line body 46 ms. 0.5 MiB per thread.
- Visible tabs still poll every three seconds, and every poll is a full capture. There is no shared watcher, no pinned reading and no evidence from a physical phone.

Implement slice 4 only: Live review and phone.

1. Shared watching. One coalesced watcher per visible checkout, shared by every tab and device. Include the linked worktree's own HEAD, refs and index. Exclude object churn and ignored output. Reuse git_dirty and the existing stream. One capture at a time per checkout with one trailing rerun. Force a fresh read at turn end and after actions. Fall back to bounded polling when watching fails, and stop watchers when nobody looks. Remove the three-second full capture for idle visible tabs.

2. Resume. On foreground, page restore, reconnect and watchdog timeout, fetch the latest publication with a plain request, independent of the stream. Deduplicate simultaneous triggers. Reconnect stalled streams. Never show a false zero while catching up.

3. Pinned reading. While someone reads, hold the badge, list, secondary count and bodies of one publication together. "Updates available" applies the newest complete publication in one action and restores the nearest surviving row. Keep open rows, anchor, focus and text selection through unrelated events. Never scroll to the agent. The server must keep a pinned publication readable for as long as a client holds it: leases last 60 seconds today, so renew them from the client and release them on close. Opening from the badge always shows the badge's exact list, including while pinned.

4. Phone. Inline expansion first. Add an optional full-screen unified view with Previous and Next in list order, and return to the same offset and focus. Every touch action is at least 44 by 44 pt. Comments need no hover. Keep the 900 px split threshold. Make the More menu, the Main folder switch, held states and the past-turn explanation comfortable at 320 px.

5. Accessibility. Keyboard activation, visible focus, expanded state, accessible path, status and spoken counts. VoiceOver announces scope, held and stale states and "Updates available" once. Respect reduced motion and increased contrast. No counter animation.

6. Rendering. Keep the existing renderer. Measure scrolling, long tasks and memory with large diffs first, and fix what misses the targets. No library migration unless the renderer misses a target and a comparison proves the improvement.

Preserve from slices 1 to 3: atomic publication, exact lazy bodies, no folded body requests, net counts, separate staging, guarded mutations only on exact live Uncommitted inputs, eight-second Undo, batched comments across scopes, Viewed per scope and content, writer slots, held states, retention limits, explicit unavailable states, and never current lines in place of a past turn.

Acceptance gate:
- Agreement: extend ops/qa/changes/reproduce.mjs. Zero inconsistent committed updates and animation frames across live updates, pinning, applying updates, scope and thread switches and reversed answers. After writes stop, every scope converges to independent Git truth.
- Timing: with 25 files up to 1 MiB changed, warm capture p95 within 250 ms and a settled local edit visible within 500 ms while idle. First rows and disclosure feedback within 100 ms p95. Warm body paint within 100 ms. No diff work over 50 ms on the main thread in normal use. Fixtures of 1, 25, 250 and 1,000 files, one huge file, many untracked files and writes during capture. At least 30 warm runs, p50 and p95, cold apart, with Git process count, CPU, memory, bytes sent and stored. Report a miss as a miss.
- Transport: on a physical iPhone over Tailscale, background the app for 10 s, 60 s and 10 min while edits land. Simulate a stalled stream and an offline return. One reconciliation each, no false zero, no involuntary scroll, no duplicate watcher. Measure Tailscale latency separately from loopback.
- Device and accessibility: light and dark, keyboard, VoiceOver, reduced motion, increased contrast, large type and long paths at 320, 390, 430 and 1440 px, and both sides of a 900 px pane. Use the simulator first, then the real phone. Label every check that needs Luka's hands and do not claim it as passed.
- Long session: at least two hours or 200 edit cycles with repeated open, close, background and resume. Watchers, leases, bodies, heap and private storage return to their baseline. No unbounded queue.
- Keep every slice 2 and 3 test, probe and Craft check passing.

Known limits to respect: trust follows only ordinary commits, amends and reverts on top of a known commit. Only the latest turn keeps its lines. Editors outside the hub cannot be queued. Branch needs a single merge base with the main folder's current branch. The capture pool is 256 MiB with 60-second leases and up to three captures at once, and history is limited to 512 MiB in .hub/changes.

Run node ops/qa/checks.mjs, reproduce.mjs, measure-history.mjs and measure-review.mjs. Write docs/research/2026-12-12-ux-changes-view/slice-4.md, update the ledger (CV10, CV11, CV12, CV13, CV14), STATE.md and ADR 0058. Ship through the normal personal GitHub PR workflow and verify the PR is merged before declaring completion.

No AI grouping, no new engine or model calls, no new thread or turn history features in this slice.

Finish with the merged PR, verification results, measured trade-offs, remaining risks and the short list of checks only Luka can do on the phone.
```
