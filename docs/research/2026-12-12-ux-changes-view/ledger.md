# Changes view: how to keep diff counts consistent, separate this thread's edits from the repo's, and fold file rows

- Report date: 2026-12-12
- Run: by hand in a deep research tool. Sources are linked inline in the report.
- Drafted by hand from the report's recommendations table, its recommended approaches and its decision list (the report has no claims table). Every row starts as open until Luka decides.
- Related: [2026-12-12-ux-thread-experience](../2026-12-12-ux-thread-experience/ledger.md), [2026-12-11-ux-premium-craft](../2026-12-11-ux-premium-craft/ledger.md).

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| CV01 | Before building anything, find out which sources feed the changes badge and the sidebar list today (edit events, git, a cache), with a triage log, since the likely cause is two sources or an error rendered as empty. | built | `ops/qa/changes/reproduce.mjs#async function run`, `apps/server/src/git.ts#export async function getGitStatus`. Four controlled Chrome failures in [slice 1](measurement.md), including cached status against empty fresh patches. |
| CV02 | Compute one revision-stamped snapshot per scope: file rows computed once tree-to-tree, every total derived by summing those rows, and the client commits only whole snapshots with the scope named next to the number. | open | Report problem 1, recommended approach. Not checked against the code yet. |
| CV03 | Capture the working tree into an immutable git tree object per revision in a hub-owned object store (temp index), so the user's index is never touched; keep working-tree `git diff HEAD` plus untracked files as the fallback. Spike and benchmark it first. | partial | `ops/qa/changes/benchmark.py#class Probe`. [Slice 1](measurement.md) compares both candidates in linked worktrees. Missing: production storage decision, integration, pin lifetime and recovery. |
| CV04 | Count definition: count all rows, include untracked files, detect renames, and mark binary and mode-only rows that have no line counts; give loading, empty, error and capped states their own look. | open | Report problem 1 and decision 2. Not checked against the code yet. |
| CV05 | Record a baseline tree at thread start and at every turn start, giving four named scopes (This turn, This thread, Uncommitted, Branch) in one list with thread-membership marks; tool events are used only for provenance. | open | Report problem 2, recommended approach, and decision 4. Not checked against the code yet. |
| CV06 | Default to the This thread scope and show a muted repo count only when it differs. | open | Report decision 6. Not checked against the code yet. |
| CV07 | Handle concurrent writers with a writer lock, and use a worktree per thread only for genuinely parallel threads, because snapshot diffs cannot separate two writers in one checkout. | open | Report problem 2 caveat and decision 5. Not checked against the code yet. |
| CV08 | Keep the thread baseline across mid-thread commits, detect foreign HEAD movement (pull, rebase, checkout) and offer a re-baseline; keep baselines for a short, explicit retention with gc. | open | Report decisions 7 and 14. Not checked against the code yet. |
| CV09 | Folded rows: status glyph, dim directory that truncates first, bright filename, tabular green and red counts with plus and minus glyphs, one whole-row toggle (accordion heading button); all rows collapsed by default with a persisted preference, Expand all and Collapse all in the header, stable order, and a viewed state that resets when the file changes. | open | Report problem 3, recommended approach. Not checked against the code yet. |
| CV10 | No auto-expand or auto-follow of the agent by default (follow is opt-in), and live updates never move content under the reader's finger. | open | Report problem 3 and decision 11. Not checked against the code yet. |
| CV11 | Engineering: a summary-first protocol, immutable hunk bodies keyed by content id, the git CLI rather than libgit2, a coalescing watcher (`@parcel/watcher`), plain-text-first highlighting with Shiki in workers, and property tests for the "never contradicts" promise. | open | Report section "Engineering". Not checked against the code yet. |
| CV12 | On every app resume, reconcile with a plain `fetch()` plus a watchdog, whatever the socket transport, because iOS socket recovery is unreliable; test it on the phone over Tailscale after backgrounding. | open | Report section "Live updates and the iOS transport" and decision 8. Not checked against the code yet. |
| CV13 | Renderer: spike `@pierre/diffs` behind an adapter with a thin custom unified renderer as the fallback, judged on time to first row, INP and heap on iPhone, bundle size and accessibility. | open | Report decision 9. Not checked against the code yet. |
| CV14 | On the phone, use the whole-row toggle with hunks in place, and a sheet with previous and next for per-file review. | open | Report decision 10. Not checked against the code yet. |
| CV15 | Treat comments as queued, line-anchored context for the next message (a visible queue with "send now") before any revert; guard any per-hunk revert by content match. | open | Report section on newer tools and decision 12. Not checked against the code yet. |
| CV16 | Later, as progressive enhancement: an LLM grouping layer computed per snapshot hash that silently falls back to the plain diff. | parked | ADR 0058 keeps stable paths first. Reopen when: repeated real reviews show difficulty navigating large mixed changes. |
| CV17 | Put a thread id trailer on commits the hub makes, so a diff or commit links back to the session that produced it. | open | Report section on newer tools, sixth idea (inference). Not checked against the code yet. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Codex iOS app release of December 10, 2026 shows change badges counting staged, unstaged and untracked files in the selected worktree | 2026-12-12 | 2027-03-12 |
| Meta acquired Conductor (November 4, 2026); its core features work until early next year and the cloud product shut down | 2026-12-12 | 2027-03-12 |
| Claude Code keeps 100 checkpoints and sweeps them at about 30 days; OpenCode prunes snapshots at 7 days | 2026-12-12 | 2027-03-12 |
