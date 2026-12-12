import type { ChangesPublication, ComparisonView, ReviewRow, Uncommitted } from "../src/types.ts";

export const row = (path: string, additions = 1, deletions = 0, side: ReviewRow["side"] = "net"): ReviewRow => ({
  path, status: "M", staged: false, unstaged: true, untracked: false, additions, deletions,
  side, bodyKey: `${side}-${path}`, size: 10, oldPath: null, label: null
});

export const view = (id: string, files: ReviewRow[]): ComparisonView => ({
  id, capturedAt: 1, files,
  totalAdditions: files.reduce((n, f) => n + f.additions, 0),
  totalDeletions: files.reduce((n, f) => n + f.deletions, 0)
});

export const uncommitted = (files: ReviewRow[], extra: Partial<Uncommitted> = {}): Uncommitted => ({
  workspaceId: "w", threadId: "t", scope: "Uncommitted", generation: "g", revision: 1, checkout: "c", index: "i", head: "0123456789",
  target: "x", branch: "feat/x", clean: files.length === 0, ahead: 0, behind: 0, worktreePath: "/w", worktreeBranch: "feat/x", isWorktree: true,
  ...view("live", files), changedCount: files.length, staged: [], work: [], ...extra
});

/** Five files since the thread began, two of them not committed yet, one from the last turn. */
export const publication = (extra: Partial<ChangesPublication> = {}): ChangesPublication => ({
  workspaceId: "w", threadId: "t", folder: "thread", generation: "g", revision: 1, capturedAt: 1, error: null,
  uncommitted: uncommitted([row("d"), row("e")]),
  thread: { state: "ready", since: 1, view: view("thread", ["a", "b", "c", "d", "e"].map((p) => row(p, 2, 1, "thread"))) },
  last: { state: "ready", runId: "r1", status: "completed", view: view("turn", [row("e", 1, 0, "turn")]) },
  branch: null, writer: null, ...extra
});
