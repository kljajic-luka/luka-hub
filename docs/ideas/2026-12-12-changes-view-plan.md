# Changes you can trust at a glance

**Plan and kickoff approved by Luka · 12 December 2026 · Luka and Codex**

Tap a number and see exactly what it counted. Review a thread’s work even after it commits. Scan filenames and line totals without loading a single line of code.

## The experience

A thread edits five files and commits three. Your main project folder has three unrelated edits. Here is the desktop view on first open. The numbers are illustrative.

```text
                                      This thread   5   +84  −21

Changes                                         feat/import
[ This thread 5 ]   Uncommitted 2                  More ⌄
Since 10:05                                      0 of 5 viewed

› R  docs/import-guide.md                            Renamed
› M  src/import/parse.ts                            +31   −8
› A  src/import/preview.ts                          +14   −0
› M  src/import/validate.ts                         +19   −3
› M  tests/import.test.ts                           +20  −10
```

The five rows explain every number in the badge. Tap **Uncommitted 2** to see the two remaining files and their own totals. A branch control switches directly to **Main folder** for the three unrelated files. The two lists never mix. Commit the last two files and **Uncommitted** becomes empty while **This thread** still shows five. Revert the thread’s entire change in a later commit and **This thread** becomes empty too.

## What is broken today

Read-only investigation at `d2a49de`. See the [report](../research/2026-12-12-ux-changes-view/report.md), [CV ledger](../research/2026-12-12-ux-changes-view/ledger.md), [craft ledger U18 and U19](../research/2026-12-11-ux-premium-craft/ledger.md) and [ADR 0048, decision 15](../adr/0048-premium-craft-redesign.md).

| Path | Finding | Consequence |
| --- | --- | --- |
| [App.tsx](../../apps/web/src/App.tsx) and [getGitStatus](../../apps/server/src/git.ts) | The badge uses status cached for three seconds, adds staged and unstaged numstats, and counts some untracked files itself. Same-project thread switches can retain the previous status. | Canceled edits inflate totals. A prior checkout or pre-commit count can survive a fresh diff. |
| [ChangesReview](../../apps/web/src/components/inspector/ChangesReview.tsx) and [diffParse](../../apps/web/src/utils/diffParse.ts) | All ignores the returned file summaries and reconstructs rows from two separately read, 200 KiB capped patches. The header can say “No changes” during a failure. The refresh key can miss different content with equal counts. | A commit between reads can leave both patches empty. Mixed staging duplicates files. Large patches lose rows. |
| [Turn completion](../../apps/server/src/server.ts), [overview](../../apps/web/src/utils/inspectorOverview.ts) and [scope filtering](../../apps/web/src/utils/changesReview.ts) | Last turn intersects the latest completed assistant message’s paths with current patches. That message can contain every dirty file at turn end. | Older work appears as new. Committed work vanishes. Changes has no whole-thread comparison. |
| [Handoff service](../../apps/server/src/handoff/service.ts) and [capture](../../apps/server/src/handoff/capture.ts) | Handoff already records a base commit, cumulative patch and turn-start HEAD. It deliberately preserves invalidated paths, even with zero net changes. | Reuse lifecycle hooks and verified commit identities. A dirty turn start cannot be reconstructed from HEAD alone. |

**Read-only triage.** The Hub worktree at `c95fc96` had a tracked +1 −9 and an untracked +15, hence two files and +16 −9. The untracked file ended with a newline. The current synthetic patch splits off an extra empty line, yielding +16 for that file alone. Another worktree at `86df8fe` had zero bytes in both patches. These are real inputs to the failure paths. No synchronized capture of the original incident was available. The report’s separate-read diagnosis fits. The badge does not count agent events. Both Git routes normally resolve the same directory, but a missing worktree can silently fall back to the main folder.

## Decision record

Luka answered each question separately. These choices govern the plan. The design details, slice boundaries and numeric targets below are proposed implementation defaults.

| # | Decision |
| --- | --- |
| 1 | Badge click opens exactly its scope, checkout, revision, rows and totals. Replace the badge and list together. |
| 2 | Count net changes once per file against a named base. Include non-ignored new files, detect renames, label nonnumeric changes and keep a separate tappable staging notice. |
| 3 | Benchmark frozen snapshots in private local Git storage against version-checked live Git. Adopt frozen capture only if it is fast and bounded. |
| 4 | Record actual files before the first editing turn and each subsequent turn. This thread survives commits and agent switches. Manual edits in the checkout count. |
| 5 | Queue a second Hub writer only in the same checkout. Explain the wait. Other worktrees stay independent. |
| 6a | Uncommitted starts in the thread checkout. Show its branch and a one-tap switch to the main folder. |
| 6b | Default to This thread. Keep Uncommitted’s file count in the selector. The badge follows selection. This supersedes ADR 0048’s Last turn default once approved. |
| 7 | Preserve the last trusted view on uncertain base movement. Offer a preview or a fresh start. Ordinary commits need no intervention. |
| 8 | Stay live while visible. Watch the active checkout, reuse Hub events and reconcile on return or a stalled connection. |
| 9 | Improve Hub’s renderer first. Fold every file initially. Load lines on demand. Evaluate alternatives only if measurements warrant it. |
| 10 | On iPhone, expand inline with optional full-screen review and Previous/Next. |
| 11 | No auto-follow. Preserve the reader’s position and offer one “Updates available” action for a newer revision. |
| 12 | Allow batched comments in every scope. Restrict Git mutations to live Uncommitted with exact content checks. Keep Stage, Unstage, Revert and Undo. |
| 13 | Park AI grouping until repeated real reviews show difficulty navigating large mixed changes. Stable paths first. |
| 14 | Retain active baselines, latest trusted view, last turn and open reviews. Collect obsolete copies automatically. Expire archived copies after seven days. |

## Comparison model

| View | Base | Target | What it answers |
| --- | --- | --- | --- |
| This thread | Actual checkout immediately before the first editing run | Latest trusted checkout capture | What net change remains since this thread started editing, including committed work? |
| Uncommitted | Selected checkout’s HEAD at capture | Same checkout’s captured files | What differs on disk from the last commit? |
| Last turn | Actual files before that run | Frozen end of that run | What changed during that interval, including shell tools and commits? |
| Branch | Merge base of the configured target and the thread tip | Captured committed thread tip | What has this branch committed since it diverged? |

- Capture after resolving the actual worktree and acquiring the writer slot, before dispatching the agent. Capture the end before releasing the slot, including cancellation or error. Label incomplete runs. During a run, Last turn continues to mean the last completed interval. A missing boundary makes that comparison unavailable.
- Persist the starting identity across agent changes, CLI session resets and branch renames. Associate it with the worktree’s lifetime. A reused path with a replacement checkout needs a new identity. Reuse a verified clean Git tree when possible. Dirty starts require the real contents. Do not infer authorship from a path or use events as line counts.
- For older threads, use a historical base only with evidence it represents the actual starting state. Otherwise show “Thread start unavailable” and offer Uncommitted or Branch with their own labels. Offer “Track from now” explicitly. Before the first edit, show “No editing turn yet.” A removed checkout must never redirect a review or action to the main folder.
- Keep the start through trusted commits. Detect changes to HEAD, refs, worktree identity and known Hub operations. A fast-forward alone cannot distinguish a local commit from incoming work. Treat ambiguous moves conservatively. Hold the last trusted revision with “Base changed.” Preview the candidate separately or explicitly start a new interval from current files. Never change user files or refs to re-baseline.
- Use one writer queue keyed by canonical checkout identity across Hub editing entry points. Reuse existing scheduling and Git mutation locks where possible. Allow reads, release on failure, cancellation and restart, and explain who is writing. External editors cannot be locked. A checkout comparison includes their changes.

### One result per comparison

| Record | Required fields and contract |
| --- | --- |
| Checkout | Workspace, opaque checkout ID and generation, current branch, resolved HEAD, index fingerprint. Server validates workspace, thread and checkout together. Never accept a client directory. |
| Boundary | Thread and optional turn ID, kind, capture time, checkout generation, tree or verified content references, HEAD, completeness and retention pins. |
| Summary | Comparison ID, scope, checkout, thread or turn, resolved base and target IDs, diff-policy version, generation and increasing revision, capture time, ordered file rows, staging metadata and availability. Totals come exclusively from the rows. |
| Row | Stable row identity within the comparison, old and new paths, status, file kind and modes, optional additions and deletions, body key, size and any limitation. Stage state is metadata. |
| Body | Immutable association with summary and row. Key includes both sides, paths, modes and diff policy. Serve Git’s exact hunks or an explicit unavailable, expired or oversized result. Never substitute a newer body. |

1. Use the Git CLI with machine-readable NUL-delimited records. Pin rename, whitespace, path, color and external diff behavior. Count every eligible path, including tests, generated files and lockfiles. Include non-ignored new files individually. Pair renames across the whole comparison before looking up a file. Preserve both paths. Never re-diff in the browser.
2. Reduce once. File count equals row count. Additions and deletions equal the sums of known numeric pairs. Pure rename, binary, mode-only and empty file changes have descriptive labels. Unknown text counts make totals explicitly partial or unavailable. A body cap never cuts the row list. A failed or malformed scan never publishes an empty success.
3. Staging is a distinct comparison of HEAD to index, with index to disk available for unstaged actions. Keep its notice visible even at zero net changes. A tap reveals the actual patches, labeled by side. Never add them to net totals. Index-only changes must invalidate action eligibility even when the net row is unchanged.
4. Publish complete summaries atomically through one client store for badge, inspector overview, file list and drawer headline. Key by full comparison identity. Discard stale responses, including after thread switches, server restarts and same-count rewrites. Keep This thread and its secondary Uncommitted count on the same captured target when comparing the thread checkout. Hide a pending secondary number until it matches. The main-folder switch changes only Uncommitted’s checkout.
5. Load a body only after explicit expansion. Deduplicate requests, bound memory, cancel abandoned reads and reject mismatched responses. If a body expires, keep the old summary labeled and offer refresh. Keep viewed marks keyed by comparison scope, checkout, file and content fingerprint. An edit clears Viewed without opening the file.
6. Reuse the same evidence for turn footers and file chips. Link a historical chip only to its matching retained comparison. Otherwise explain that the review expired and offer the current file. Never substitute current line totals for an old turn.

### Capture, refresh and retention

- **Frozen candidate.** Use a Hub-owned private object store and temporary index outside the checkout, including for linked worktrees. Reuse unchanged objects safely. Never write the user’s index, refs or working files. Compare two immutable trees. Recheck for changes during capture and coalesce another pass. A directory scan is not an atomic filesystem snapshot.
- **Lean comparison.** Measure a named-base Git diff plus explicit untracked handling and version-checked body requests. Reject stale bodies and refresh the summary as a unit. Use durable boundary captures for dirty starts and completed turns even if live reads win. If neither can preserve open reviews and exact baselines within budget, stop for a smaller design before rollout.
- **Local data.** Keep stored objects private and outside source control. Honor ignore and sensitive-file exclusions. Never follow symlinks outside the root, expose ignored secrets, copy snapshots to a model or log patches. Bound file sizes and total storage. Under pressure, evict unpinned content first and surface a degraded state before losing a required baseline. Keep existing handoff evidence under its own policy.
- **Lifetime.** Pin the active thread start, in-flight turn start, latest trusted comparison, last completed pair and reviews held by any client. Release open pins on close or expired session lease. Collect superseded objects after releasing references. Archive starts a seven-day expiry. Deletion releases references immediately. On restart reconcile pins, interrupted captures and orphaned objects. No new permanent turn archive.
- **Live refresh.** Share a coalesced watcher per visible checkout. Include the correct linked-worktree HEAD, refs and index. Exclude object churn and ignored build output. Reuse `git_dirty` and existing streaming infrastructure. Run one capture at a time per checkout with one trailing rerun. Force fresh reads at turn end and after actions. Bound polling when watching fails. Stop idle watchers.
- **Resume.** On foreground, page restore, reconnect or watchdog timeout, fetch the latest summary independently of the stream. Deduplicate simultaneous triggers. Reconnect stalled streams. A pinned reader sees the pending update rather than a forced swap.

## Interaction details

- **Navigation.** Show This thread and Uncommitted as the two primary choices. Put Last turn and Branch in More. Name the selected scope beside the badge. Expose the exact base and time on demand. Keep both signs readable on narrow screens. Use the existing inspector sheet on mobile. Reopening from the badge always reveals its list, including when pinned. Never auto-switch because one view is empty.
- **Rows.** Stable path order. A single disclosure button contains chevron, compact status, dim directory, prominent filename and right-aligned tabular green additions and red deletions. Truncate the directory first and preserve a distinguishing suffix for duplicate filenames. Provide the full path and rename origin accessibly. Use descriptive text for nonnumeric rows. No line DOM, highlighting, patch fetch or automatic expansion for a folded row.
- **Reading.** Start folded even for one file. Permit multiple open rows. An explicit filename jump can open its target once. Keep Viewed separate from the toggle. Offer Collapse all when useful. Preserve open rows, anchor, focus and text selection through unrelated events. While reading, hold the badge, list, secondary count and bodies together. “Updates available” applies the latest complete revision in one action and restores the nearest surviving row. Never jump to the agent.
- **Phone and accessibility.** Give each touch action at least 44 × 44 pt. Support keyboard activation, visible focus, expanded state, accessible path, status and spoken counts. Provide touch access to comments without hover. Inline first, optional full-screen unified view with Previous/Next in the same order. Return to the same offset and focus. Preserve the existing desktop split threshold of 900 px of pane width. Respect reduced motion and increased contrast. Skip counter animation.
- **States.** Initial load has no invented zeros. Only a complete zero-row summary can say “No changes” for that scope. If staged work exists, say “No net changes” next to its notice. On failure keep the same checkout’s last good view labeled stale with Retry. Empty, loading, partial, unavailable, offline and changed-base states are distinct. Large rows retain their counts when known and explain any missing detail.
- **Actions.** Keep draft line comments and explicit batched send across scopes. Anchor to scope, checkout, content, side, path and line. Flag drift and preserve drafts. Open live Uncommitted for Git actions. Preserve current worktree, run and auto-run restrictions. Main-folder inspection grants no new write permissions. Never route a main-folder action through the thread ID by accident.
- **Mutation checks.** Under the checkout lock, validate the exact current index and worktree inputs, file identity, side and hunk content before Stage, Unstage, Revert or Undo. Position and header alone are insufficient. Reject stale actions with a clear refresh path. Keep the eight-second Undo for Revert, guarded by the expected post-revert content. Refresh the entire affected comparison on success.

## Delivery and proof

One independently reviewable slice at a time after approval. Keep the current path available until its replacement passes. Switch the badge and corresponding list together. No separate cutover for a counter.

| Slice | Change | Stop gate |
| --- | --- | --- |
| 1. Reproduce and measure | Record a failing sequence in a disposable Hub. Benchmark frozen and version-checked capture using identical fixtures. Record an ADR after approval, including the ADR 0048 amendment. | Show a reproducible mismatch, the failing transition and a measured choice. No production UI change. If neither candidate meets the contract, return the evidence before expanding scope. |
| 2. One Uncommitted view | Implement the shared summary, staging notice, identity checks, explicit states, folded rows and lazy bodies. Connect the title bar, overview, inspector and commit drawer. Guard mutations and preserve comments from the first cutover. | Zero inconsistent frames across delayed responses, commits and switches. No folded patch requests. No regression to staged or mixed hunks. |
| 3. Thread and turn history | Integrate actual boundaries across execution paths, writer queue, retention, drift handling, checkout switch, default This thread, Last turn and Branch. Update chips, footers and overview. | Prove commit survival, isolation, honest legacy behavior, queue recovery and bounded storage. Change the old default in craft checks in the same slice. |
| 4. Live review and phone | Add shared watching, resume reconciliation, pinned reading, full-screen phone navigation and measured rendering fixes. | Pass device, accessibility, timing and long-session tests. No library migration unless the existing renderer misses measured targets and a comparison proves an improvement. |

**Proposed performance gates, pending measurement.** Compare cold and warm runs on the Mac mini, using an isolated copy of Luka Hub and fixtures with 1, 25, 250 and 1,000 files, one huge file, many untracked files and writes during capture. Record at least 30 warm runs per ordinary workload. Report p50 and p95, Git process count, CPU, peak memory, bytes transferred and stored, and growth after cleanup. Record cold starts separately.

- For 25 ordinary files totaling up to 1 MiB changed, target p95 warm capture within 250 ms and a settled local edit visible within 500 ms while idle. Benchmark end-to-end latencies separately over Tailscale.
- Opening from a populated badge uses existing rows with no network dependency. Target first visible rows and disclosure feedback within 100 ms p95. Warm body paint within 100 ms. For a cold body, show immediate local feedback and measure transfer separately. No diff work blocking the main thread for over 50 ms during normal interaction.
- For larger inputs, require responsive scrolling and immediate controls, explicit limits, zero silent omissions and no unbounded queue or heap growth. Repeated open, close and resume cycles must release unpinned bodies and watchers. Set the storage ceiling from measured churn before enabling persistent capture. Never trade accuracy for the timing target.

### Tests that enforce the contract

**Check every rendered state.** Instrument the badge and list in browser tests with their comparison IDs and revisions. Observe committed UI updates and sample animation frames during races. A settled badge must have the same identity, scope, revision, file count and signed sums as its list. On click the first visible rows must already match. After writes stop, require convergence to a fresh independent Git comparison. Consistently stale data fails too.

| Suite | Proof required |
| --- | --- |
| Git fixtures | Compare paths, statuses and signed counts to independently prepared expected trees with identical diff policy. Cover tracked, nested untracked, ignored, empty, final newline, CRLF, whitespace, binary, mode, symlink, submodule, rename with edits, deletion, conflict, spaces, tabs, Unicode and unusual Git config. Never parse a skipped record as clean. |
| Arithmetic and bodies | For every complete text body, count added and removed hunk lines independently, excluding headers and newline notes. Match its row. Every eligible file appears exactly once. Total equals the reduction over all rows regardless of folding, Viewed or loaded bodies. Test the 15-line newline case, capped bodies, old 200 KiB cutoff, binary-only lists and same-count content changes. |
| Stage cancellation | Stage A → B and restore A on disk. Require zero net rows, visible staging notice and correct separate patches. Repeat with staged add then delete, partial staging and multiple edits to one file. Inspecting staging cannot alter the net badge. |
| Deterministic races | Pause between dirty status and a commit, reverse response order, switch from a dirty thread to a clean sibling, switch checkout, delete and recreate a worktree, expire a body during open, interrupt a capture and restart the server. Never display another checkout’s data, a stale body under fresh counts or an error as empty. |
| Generated histories | Seed and replay random write, add, rename, delete, chmod, commit, stash, checkout and revert sequences with delayed reads, dropped events and mid-write changes. Assert invariants at each publication, then compare settled state to Git. Save minimal failing traces without file contents. |
| Scope lifecycle | Dirty start, no-op turn, shell edit, manual edit, agent switch, commit, later revert, cancellation, concurrent writers, branch rename, pull, rebase, missing history, archive and expiry. Rehearse the five-file example. Verify no leakage between checkout IDs and no supplied baseline is silently replaced. |
| Interaction and actions | No mounted code lines or body requests while folded. One tap or keyboard action expands exactly one target. Preserve Viewed semantics, touch comments, one batched send, Previous/Next and restored focus. Change hunk text without changing its header and reject every stale mutation including Undo. Check real index, refs and files before and after read-only capture. |
| Devices and transport | Test light and dark, keyboard, VoiceOver, reduced motion, large type and long paths at 320, 390, 430 and 1440 px. Test both sides of 900 px pane width. On physical iPhone over Tailscale, background for 10 s, 60 s and 10 min while edits land. Simulate a stalled stream and offline return. Confirm one reconciliation, no false zero, no involuntary scroll and no duplicate watcher. |

Extend `apps/server/test`, `apps/web/test` and `ops/qa/craft.mjs`, including `changes-review`, `review-comments`, inspector navigation, turn footers and keyboard checks. Preserve existing protections while replacing obsolete assertions about defaults and initially expanded lines. Run `node ops/qa/checks.mjs` before each implementation PR. Report device checks separately and label any missing evidence.

**Research trace.** CV01 covers the diagnosis. CV02 to CV08 cover summaries, capture, scopes, isolation and drift. CV09 to CV14 cover review, transport and rendering. CV15 extends existing U19 actions. CV16 is parked. CV17 commit trailers and new model calls are outside scope. Update ledger evidence as each slice lands. Keep the [thread experience plan](2026-12-12-thread-experience-plan.md) aligned. No new paid services or automatic attribution claims.

## Kickoff for the next session

Luka approved starting with slice 1 in the next session. Stop at its measurement gate before choosing a production storage design.

```text
Work in kljajic-luka/luka-hub. Read AGENTS.md, docs/LESSONS.md, STATE.md and docs/ideas/2026-12-12-changes-view-plan.md on docs/changes-view-plan. If the plan is absent from your checkout, read it from that local branch. Follow Luka’s recorded decisions. Read the Changes report and ledger, ADR 0048 decision 15, and craft U18/U19. Check current source before changing it.

Start with slice 1 only in an isolated branch and worktree. Reproduce the contradictory badge and empty sidebar in a disposable Hub with controlled timing. Trace checkout, scope, revision, cache age, counts and response order without source text. Include a post-commit stale badge, a same-repo thread switch, staged cancellation and the untracked trailing-newline bug. Preserve these as regression fixtures.

Benchmark private frozen Git snapshots against version-checked live Git on the same workloads in the plan. Include a dirty turn start, new files, a linked worktree, concurrent writes, cleanup and user-index integrity. Reuse the existing worktree and handoff lifecycle. Protect secrets and the live checkout. No production UI cutover, new renderer, new transport or AI grouping in this slice.

Return the reproducible trace, regression results, p50/p95 timings, resource and storage costs, recommended choice, ADR and remaining risks. Run the repository checks and report what was actually verified. Stop at the slice 1 gate with a copy-ready kickoff for slice 2 if it passes. If neither option meets the contract, show the measured trade-off and ask Luka one clickable question before proceeding.
```
