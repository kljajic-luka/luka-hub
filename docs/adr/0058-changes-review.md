# 0058. One comparison for the Changes badge and review

Accepted product decisions, 2026-12-12. Luka approved the [plan](../ideas/2026-12-12-changes-view-plan.md). Codex measured slice 1. Production storage remains undecided.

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
