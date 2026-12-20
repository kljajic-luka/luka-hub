import { describe, expect, it } from "vitest";
import {
  checkoutLabel,
  resolveCurrentTarget,
  scopeFactsText,
  selectScope,
  turnSavedForThread
} from "../src/utils/changesReview.ts";
import {
  canRestoreReturn,
  itemMatchesScope,
  resolveInspectorEscape,
  type InspectorReturnPoint
} from "../src/utils/inspectorSource.ts";
import { firstChangeLineIndex } from "../src/utils/reviewRows.ts";
import type { DiffHunk } from "../src/utils/diffParse.ts";
import { publication, row, uncommitted, view } from "./changesFixture.ts";

describe("turnSavedForThread (wrong-target guards)", () => {
  it("refuses a saved turn from another thread or from the main folder publication", () => {
    const t1Pub = publication({
      threadId: "t1",
      folder: "thread",
      last: { state: "ready", runId: "r1", status: "completed", view: view("last-1", [row("src/a.ts")]) }
    });
    expect(turnSavedForThread("r1", t1Pub, "t1")).toBe(true);
    expect(turnSavedForThread("r1", t1Pub, "t2")).toBe(false);
    expect(turnSavedForThread("r2", t1Pub, "t1")).toBe(false);
    expect(turnSavedForThread("r1", { ...t1Pub, folder: "main" }, "t1")).toBe(false);
    expect(turnSavedForThread("r1", t1Pub, null)).toBe(false);
    expect(turnSavedForThread(null, t1Pub, "t1")).toBe(false);
  });
});

describe("resolveCurrentTarget (F49: explicit current file, no silent substitution)", () => {
  it("does not substitute another thread's checkout", () => {
    const t1 = publication({
      threadId: "t1",
      uncommitted: uncommitted([row("src/streaks.ts")], { threadId: "t1", isWorktree: true, branch: "feat/t1" })
    });
    expect(resolveCurrentTarget("src/streaks.ts", t1, false, "t2")).toMatchObject({ kind: "loading" });
  });

  it("picks the scope that actually holds the exact path, never another file with the same name", () => {
    const pub = publication({
      thread: { state: "ready", view: view("thread", [row("src/other.ts")]) },
      uncommitted: uncommitted([row("src/streaks.ts")], { isWorktree: false, branch: "main" })
    });
    expect(resolveCurrentTarget("src/streaks.ts", pub, false, "t")).toEqual({
      kind: "diff",
      checkout: "Main folder",
      scope: "uncommitted",
      path: "src/streaks.ts",
      renamedFrom: null
    });

    const decoy = publication({
      thread: { state: "ready", view: view("thread", [row("other/streaks.ts")]) },
      uncommitted: uncommitted([], { isWorktree: false, branch: "main" })
    });
    expect(resolveCurrentTarget("src/streaks.ts", decoy, false, "t")).toEqual({
      kind: "absent",
      checkout: "Main folder",
      path: "src/streaks.ts",
      canOpenMarkdown: false,
      fallbackScope: "thread"
    });
  });

  it("follows a renamed file explicitly instead of landing on No changes", () => {
    const renamed = { ...row("src/new-streaks.ts", 1, 0, "thread"), oldPath: "src/streaks.ts", status: "R" };
    const pub = publication({
      thread: { state: "ready", view: view("thread", [renamed]) },
      uncommitted: uncommitted([], { isWorktree: true, branch: "feat/streaks" })
    });
    expect(resolveCurrentTarget("src/streaks.ts", pub, false, "t")).toEqual({
      kind: "diff",
      checkout: "this thread's folder",
      branch: "feat/streaks",
      scope: "thread",
      path: "src/new-streaks.ts",
      renamedFrom: "src/streaks.ts"
    });
  });

  it("blocks protected and too-large files with a plain reason and no bypass", () => {
    const envRow = { ...row(".env.local", 0, 0), label: "Protected" };
    const bigRow = { ...row("assets/dump.bin", 0, 0), label: "Too large" };
    const pub = publication({
      thread: { state: "legacy", view: null },
      uncommitted: uncommitted([envRow, bigRow], { isWorktree: false, branch: "main" })
    });
    expect(resolveCurrentTarget(".env.local", pub, false, "t")).toMatchObject({
      kind: "blocked",
      checkout: "Main folder",
      label: "Protected",
      path: ".env.local"
    });
    expect(resolveCurrentTarget("assets/dump.bin", pub, false, "t")).toMatchObject({
      kind: "blocked",
      checkout: "Main folder",
      label: "Too large",
      path: "assets/dump.bin"
    });
  });

  it("offers Markdown current-file reading when absent from current diff, and no dead button on empty checkouts", () => {
    const clean = publication({
      thread: { state: "legacy", view: null },
      uncommitted: uncommitted([], { isWorktree: false, branch: "main" })
    });
    expect(resolveCurrentTarget("docs/plan.md", clean, false, "t")).toEqual({
      kind: "absent",
      checkout: "Main folder",
      path: "docs/plan.md",
      canOpenMarkdown: true,
      fallbackScope: null
    });
    expect(resolveCurrentTarget("src/streaks.ts", clean, false, "t")).toEqual({
      kind: "absent",
      checkout: "Main folder",
      path: "src/streaks.ts",
      canOpenMarkdown: false,
      fallbackScope: null
    });
    expect(resolveCurrentTarget(null, clean, false, "t")).toEqual({
      kind: "absent",
      checkout: "Main folder",
      path: null,
      canOpenMarkdown: false,
      fallbackScope: null
    });
  });

  it("reports unavailable checkouts honestly and preserves stale diffs on refresh error", () => {
    const gone = publication({
      thread: { state: "failed", reason: "Folder is missing.", view: null },
      uncommitted: null,
      error: "This thread's folder is gone."
    });
    expect(resolveCurrentTarget("src/streaks.ts", gone, false, "t")).toMatchObject({
      kind: "unavailable",
      reason: "This thread's folder is gone."
    });
    expect(checkoutLabel(publication({ uncommitted: uncommitted([], { isWorktree: false }) }), false)).toBe("Main folder");
    expect(checkoutLabel(publication({ uncommitted: uncommitted([], { isWorktree: true, branch: "feat/x" }) }), false)).toBe("this thread's folder");
    expect(checkoutLabel(publication({ uncommitted: uncommitted([], { isWorktree: true, branch: "feat/x" }) }), true)).toBe("Main folder");

    const stale = selectScope("thread", publication(), "Hub offline");
    expect(stale.status).toBe("stale");
    expect(stale.view?.files.length).toBe(5);
  });
});

describe("scopeFactsText (S18: plain menu copy without internal jargon)", () => {
  it("avoids internal start wording, raw branch names, and Read timestamps", () => {
    const legacy = publication({
      thread: { state: "legacy", view: null },
      uncommitted: uncommitted([], { branch: "feat/internal-branch-xyz" })
    });
    const text = scopeFactsText(legacy, () => "Dec 16, 2:10 PM");
    expect(text).not.toMatch(/saved start/i);
    expect(text).not.toContain("feat/internal-branch-xyz");
    expect(text).not.toMatch(/\bRead\b/);
    expect(text).toContain("Not tracked from the start");
    expect(text).toContain("Updated Dec 16, 2:10 PM");

    const tracked = publication({
      thread: { state: "ready", since: 1_700_000_000_000, view: view("v", []) },
      uncommitted: uncommitted([], { branch: "feat/internal-branch-xyz" })
    });
    const trackedText = scopeFactsText(tracked, () => "Dec 16, 2:10 PM");
    expect(trackedText).toContain("Tracking since Dec 16, 2:10 PM");
    expect(trackedText).not.toContain("feat/internal-branch-xyz");
  });
});

describe("Inspector source scoping and Escape return (ADR 0075, U16)", () => {
  const ret = (over: Partial<InspectorReturnPoint> = {}): InspectorReturnPoint => ({
    messageId: "m1",
    element: null,
    scrollTop: 420,
    selection: null,
    scope: "ws\u0000t1",
    priorOpen: false,
    priorView: "overview",
    ...over
  });

  it("refuses items or return points belonging to another thread or workspace", () => {
    expect(itemMatchesScope({ workspaceId: "ws", threadId: "t1" }, "ws", "t1")).toBe(true);
    expect(itemMatchesScope({ workspaceId: "ws", threadId: "t1" }, "ws", "t2")).toBe(false);
    expect(itemMatchesScope({ workspaceId: "ws", threadId: "t1" }, "other", "t1")).toBe(false);
    expect(canRestoreReturn(ret({ scope: "ws\u0000t1" }), "ws\u0000t1")).toBe(true);
    expect(canRestoreReturn(ret({ scope: "ws\u0000t1" }), "ws\u0000t2")).toBe(false);
  });

  it("backs out exactly one level on Escape and protects unsaved input", () => {
    expect(resolveInspectorEscape({
      hasUnsavedComment: true, hasExpandedOverlay: true, hasItem: true, view: "changes",
      fromReply: true, returnPoint: ret(), currentScope: "ws\u0000t1"
    })).toBe("keep-editing");

    expect(resolveInspectorEscape({
      hasUnsavedComment: false, hasExpandedOverlay: true, hasItem: true, view: "changes",
      fromReply: true, returnPoint: ret(), currentScope: "ws\u0000t1"
    })).toBe("collapse-expanded");

    expect(resolveInspectorEscape({
      hasUnsavedComment: false, hasExpandedOverlay: false, hasItem: true, view: "changes",
      fromReply: true, returnPoint: ret({ priorOpen: false }), currentScope: "ws\u0000t1"
    })).toBe("close-inspector-and-restore");

    expect(resolveInspectorEscape({
      hasUnsavedComment: false, hasExpandedOverlay: false, hasItem: true, view: "files",
      fromReply: true, returnPoint: ret({ priorOpen: true, priorView: "files" }), currentScope: "ws\u0000t1"
    })).toBe("restore-prior-view");

    expect(resolveInspectorEscape({
      hasUnsavedComment: false, hasExpandedOverlay: false, hasItem: false, view: "changes",
      fromReply: true, returnPoint: ret({ priorOpen: false }), currentScope: "ws\u0000t1"
    })).toBe("close-inspector-and-restore");

    expect(resolveInspectorEscape({
      hasUnsavedComment: false, hasExpandedOverlay: false, hasItem: false, view: "changes",
      fromReply: false, returnPoint: null, currentScope: "ws\u0000t1"
    })).toBe("back-to-overview");

    expect(resolveInspectorEscape({
      hasUnsavedComment: false, hasExpandedOverlay: false, hasItem: false, view: "overview",
      fromReply: false, returnPoint: null, currentScope: "ws\u0000t1"
    })).toBe("none");

    // Stale return point from another thread never closes the current Inspector for that old thread.
    expect(resolveInspectorEscape({
      hasUnsavedComment: false, hasExpandedOverlay: false, hasItem: false, view: "changes",
      fromReply: true, returnPoint: ret({ scope: "ws\u0000old", priorOpen: false }), currentScope: "ws\u0000new"
    })).toBe("back-to-overview");
  });
});

describe("firstChangeLineIndex (F50: open straight to the first change)", () => {
  const hunk = (lines: DiffHunk["lines"]): DiffHunk => ({
    index: 0, header: "@@ -1,3 +1,3 @@", oldStart: 1, newStart: 1, additions: 0, deletions: 0, lines
  });

  it("skips leading context lines and finds the first added or removed line", () => {
    expect(firstChangeLineIndex([
      hunk([
        { kind: "ctx", oldNo: 1, newNo: 1, text: "a" },
        { kind: "ctx", oldNo: 2, newNo: 2, text: "b" },
        { kind: "del", oldNo: 3, newNo: null, text: "c" },
        { kind: "add", oldNo: null, newNo: 3, text: "d" }
      ])
    ])).toBe(2);
    expect(firstChangeLineIndex([
      hunk([{ kind: "ctx", oldNo: 1, newNo: 1, text: "a" }]),
      hunk([{ kind: "add", oldNo: null, newNo: 2, text: "b" }])
    ])).toBe(1);
    expect(firstChangeLineIndex([
      hunk([{ kind: "ctx", oldNo: 1, newNo: 1, text: "a" }, { kind: "note", oldNo: null, newNo: null, text: "\\ No newline" }])
    ])).toBe(-1);
  });
});
