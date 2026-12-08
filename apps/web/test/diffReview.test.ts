import { afterEach, describe, expect, it } from "vitest";
import {
  getDiffFooterPlan,
  readDiffWrapPref,
  suggestCommitMessage,
  writeDiffWrapPref
} from "../src/utils/diffReview.ts";
import type { GitStatusResult } from "../src/types.ts";

function makeStatus(overrides: Partial<GitStatusResult> = {}): GitStatusResult {
  return {
    branch: "feat/menu-order",
    clean: false,
    ahead: 0,
    behind: 0,
    worktreePath: "/tmp/wt",
    worktreeBranch: "feat/menu-order",
    isWorktree: true,
    aheadCommits: 0,
    targetBranch: "main",
    files: [{ path: "menu.html", status: "?", additions: 10, deletions: 0 }],
    changedCount: 1,
    ...overrides
  };
}

describe("diffReview helpers", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it("builds concise conventional commit suggestions from thread title, branch, or files", () => {
    expect(
      suggestCommitMessage({
        threadTitle: "Add sourdough menu and morning pickup form",
        branch: "feat/menu-order"
      })
    ).toBe("feat: add sourdough menu and morning pickup form");

    expect(
      suggestCommitMessage({
        threadTitle: "SQLite connection pool fix",
        branch: "fix/sqlite-pool"
      })
    ).toBe("fix: SQLite connection pool fix");

    expect(
      suggestCommitMessage({
        threadTitle: "fix(web): keep 320px header unclipped",
        branch: "feat/something-else"
      })
    ).toBe("fix(web): keep 320px header unclipped");

    expect(
      suggestCommitMessage({
        threadTitle: "New thread",
        branch: "refactor/extract-diff-helper"
      })
    ).toBe("refactor: extract diff helper");

    expect(
      suggestCommitMessage({
        threadTitle: "New thread",
        branch: "chore/new-session",
        files: [{ path: "src/index.html", status: "M", additions: 2, deletions: 1 }]
      })
    ).toBe("chore: update index.html");

    expect(
      suggestCommitMessage({
        threadTitle: "",
        branch: "main",
        files: [
          { path: "a.ts", status: "M", additions: 1, deletions: 0 },
          { path: "b.ts", status: "?", additions: 5, deletions: 0 },
          { path: "c.ts", status: "M", additions: 2, deletions: 2 }
        ]
      })
    ).toBe("chore: update 3 files");
  });

  it("plans DiffDrawer footer actions cleanly for dirty vs ready-to-merge states", () => {
    expect(getDiffFooterPlan(null, "t-1", false)).toEqual({
      showCommit: false,
      showDiscard: false,
      showMerge: false,
      mergePrimary: false,
      canMerge: false
    });

    expect(getDiffFooterPlan(makeStatus({ clean: false }), "t-1", false)).toEqual({
      showCommit: true,
      showDiscard: true,
      showMerge: true,
      mergePrimary: false,
      canMerge: false
    });

    expect(
      getDiffFooterPlan(makeStatus({ clean: true, aheadCommits: 2, changedCount: 0, files: [] }), "t-1", true)
    ).toEqual({
      showCommit: false,
      showDiscard: false,
      showMerge: true,
      mergePrimary: true,
      canMerge: true
    });

    expect(
      getDiffFooterPlan(makeStatus({ clean: true, aheadCommits: 0, changedCount: 0, files: [] }), "t-1", false)
    ).toEqual({
      showCommit: false,
      showDiscard: false,
      showMerge: false,
      mergePrimary: false,
      canMerge: false
    });

    expect(
      getDiffFooterPlan(makeStatus({ clean: true, isWorktree: false, aheadCommits: 0 }), null, false)
    ).toEqual({
      showCommit: false,
      showDiscard: false,
      showMerge: false,
      mergePrimary: false,
      canMerge: false
    });
  });

  it("persists diff wrap preference and defaults to phone viewport when unset", () => {
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        }
      }
    };

    expect(readDiffWrapPref(true)).toBe(true);
    expect(readDiffWrapPref(false)).toBe(false);

    writeDiffWrapPref(false);
    expect(readDiffWrapPref(true)).toBe(false);

    writeDiffWrapPref(true);
    expect(readDiffWrapPref(false)).toBe(true);
  });
});
