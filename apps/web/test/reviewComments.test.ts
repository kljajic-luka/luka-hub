import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../src/utils/diffParse.ts";
import {
  captureLineContext,
  commentAnchor,
  commentSideBadge,
  defaultCommentLine,
  formatReviewComments,
  matchCommentInHunks,
  pairedSideLine,
  reanchorComment,
  resolveCommentRoute,
  type ReviewComment
} from "../src/utils/reviewComments.ts";
import { publication, row, uncommitted, view } from "./changesFixture.ts";

const hunksOf = (body: string) => parseUnifiedDiff(`diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n${body}`)[0]!.hunks;

describe("review comments (ADR 0048 D4, iPhone audit 21)", () => {
  it("anchors on the new side, or the old side for a removed line", () => {
    expect(commentAnchor("a.ts", { kind: "add", oldNo: null, newNo: 14, text: "const key = 1;" })).toEqual({
      key: "a.ts:new:14",
      path: "a.ts",
      line: 14,
      side: "new",
      quote: "+ const key = 1;"
    });
    expect(commentAnchor("a.ts", { kind: "del", oldNo: 9, newNo: null, text: "old" }).key).toBe("a.ts:old:9");
  });

  it("sends every comment as one message, in file and line order", () => {
    const c = (path: string, line: number, text: string): ReviewComment => ({ id: `${path}${line}`, path, line, side: "new", quote: "+ x", text });
    const msg = formatReviewComments([c("src/b.ts", 3, "Second file"), c("src/a.ts", 20, "Later"), c("src/a.ts", 4, "First\nTwo lines")]);
    expect(msg.startsWith("Review comments on the diff (3 comments).")).toBe(true);
    expect(msg.indexOf("src/a.ts:4")).toBeLessThan(msg.indexOf("src/a.ts:20"));
    expect(msg.indexOf("src/a.ts:20")).toBeLessThan(msg.indexOf("src/b.ts:3"));
    expect(msg).toContain("1. src/a.ts:4\n   > + x\n   First\n   Two lines");
  });

  it("picks the added line by default on a modified hunk, falling back to removed only for deletions (S15)", () => {
    const [mod] = hunksOf([
      "@@ -1,3 +1,3 @@",
      " const top = true;",
      "-const count = 1;",
      "+const count = 2;",
      " export default count;"
    ].join("\n"));
    expect(defaultCommentLine(mod!)).toMatchObject({ kind: "add", newNo: 2, text: "const count = 2;" });

    const [delOnly] = hunksOf([
      "@@ -1,3 +1,2 @@",
      " const top = true;",
      "-const obsolete = 1;",
      " export default top;"
    ].join("\n"));
    expect(defaultCommentLine(delOnly!)).toMatchObject({ kind: "del", oldNo: 2, text: "const obsolete = 1;" });
  });

  it("pairs corresponding removed and added lines so the editor can switch sides (F51, S15)", () => {
    const [hunk] = hunksOf([
      "@@ -1,4 +1,4 @@",
      " const a = 0;",
      "-const b = 1;",
      "-const c = 2;",
      "+const b = 10;",
      "+const c = 20;",
      " export { a, b, c };"
    ].join("\n"));
    const delB = hunk!.lines[1]!;
    const delC = hunk!.lines[2]!;
    const addB = hunk!.lines[3]!;
    const addC = hunk!.lines[4]!;
    expect(pairedSideLine(hunk!, delB)).toBe(addB);
    expect(pairedSideLine(hunk!, delC)).toBe(addC);
    expect(pairedSideLine(hunk!, addB)).toBe(delB);
    expect(pairedSideLine(hunk!, addC)).toBe(delC);
    expect(pairedSideLine(hunk!, hunk!.lines[0]!)).toBeNull();
  });

  it("formats side badges, block ranges, and earlier-version tags honestly", () => {
    expect(commentSideBadge("new", "add", "+ foo")).toMatchObject({ symbol: "+", label: "Added" });
    expect(commentSideBadge("old", "del", "- foo")).toMatchObject({ symbol: "−", label: "Removed" });
    expect(commentSideBadge("new", "ctx", "  foo")).toMatchObject({ symbol: "=", label: "Context" });

    const block: ReviewComment = { id: "b1", path: "src/a.ts", line: 10, endLine: 14, side: "new", quote: "+ start", scope: "uncommitted", text: "Simplify this block" };
    expect(formatReviewComments([block], { earlierIds: new Set(["b1"]) })).toContain("1. src/a.ts:10-14 (earlier version, from Uncommitted)");
    const removedBlock: ReviewComment = { id: "b2", path: "src/a.ts", line: 3, endLine: 5, side: "old", quote: "- old", text: "Why remove?" };
    expect(formatReviewComments([removedBlock])).toContain("1. src/a.ts:3-5 (removed lines)");
  });

  it("tracks a comment to its exact shifted line after edits above it, without mutating the comment (S16)", () => {
    const [beforeHunk] = hunksOf([
      "@@ -1,4 +1,4 @@",
      " export function calc() {",
      "-  const step = 1;",
      "+  const step = 2;",
      "   const total = step * 3;",
      "   return total;"
    ].join("\n"));
    const addedLine = beforeHunk!.lines[2]!;
    const anchor = commentAnchor("src/a.ts", addedLine);
    const ctx = captureLineContext(beforeHunk!, addedLine);
    const saved: ReviewComment = {
      id: "c1",
      fingerprint: "wt:uncommitted:oldkey",
      scope: "uncommitted",
      checkout: "wt",
      path: anchor.path,
      line: anchor.line,
      side: anchor.side,
      lineKind: "add",
      quote: anchor.quote,
      ...ctx,
      text: "Double check this factor"
    };
    const snapshot = { ...saved };

    // Five lines inserted above the commented line; line 2 is now line 7.
    const afterHunks = hunksOf([
      "@@ -1,9 +1,9 @@",
      " // line 1",
      " // line 2",
      " // line 3",
      " // line 4",
      " // line 5",
      " export function calc() {",
      "-  const step = 1;",
      "+  const step = 2;",
      "   const total = step * 3;",
      "   return total;"
    ].join("\n"));

    const match = matchCommentInHunks(saved, afterHunks);
    expect(match.status).toBe("matched");
    if (match.status === "matched") {
      expect(match.lineNo).toBe(7);
      expect(match.side).toBe("new");
      expect(match.confidence).toBe("exact");
    }
    // Never silently retargeted.
    expect(saved).toEqual(snapshot);

    // Explicit re-anchor preserves id and text and moves to line 7.
    if (match.status === "matched") {
      const moved = reanchorComment(saved, { path: "src/a.ts", fingerprint: "wt:uncommitted:newkey", scope: "uncommitted", checkout: "wt" }, afterHunks[0]!, match.line);
      expect(moved.id).toBe("c1");
      expect(moved.text).toBe("Double check this factor");
      expect(moved.line).toBe(7);
      expect(moved.fingerprint).toBe("wt:uncommitted:newkey");
    }
  });

  it("disambiguates duplicate identical lines with context and flags ambiguous matches without guessing", () => {
    const [h1] = hunksOf([
      "@@ -1,7 +1,7 @@",
      " function alpha() {",
      "+  return value;",
      " }",
      " function beta() {",
      "+  return value;",
      " }",
      " // end"
    ].join("\n"));
    const secondReturn = h1!.lines[4]!;
    const ctx = captureLineContext(h1!, secondReturn);
    const saved: ReviewComment = {
      id: "dup",
      path: "src/a.ts",
      line: 5,
      side: "new",
      quote: "+   return value;",
      ...ctx,
      text: "Check beta"
    };
    const shifted = hunksOf([
      "@@ -1,10 +1,10 @@",
      " // banner 1",
      " // banner 2",
      " // banner 3",
      " function alpha() {",
      "+  return value;",
      " }",
      " function beta() {",
      "+  return value;",
      " }",
      " // end"
    ].join("\n"));
    const match = matchCommentInHunks(saved, shifted);
    expect(match).toMatchObject({ status: "matched", lineNo: 8, side: "new", confidence: "exact" });

    // Without context, duplicate lines must report ambiguous instead of guessing line 5 or line 8.
    const noCtx: ReviewComment = { id: "noctx", path: "src/a.ts", line: 5, side: "new", quote: "+   return value;", text: "Which one?" };
    const amb = matchCommentInHunks(noCtx, shifted);
    expect(amb.status).toBe("ambiguous");
    if (amb.status === "ambiguous") {
      expect(amb.candidates.map((c) => c.lineNo)).toEqual([5, 8]);
    }

    // Deleted content with no match reports missing.
    const gone: ReviewComment = { id: "gone", path: "src/a.ts", line: 2, side: "new", quote: "+ const vanished = true;", text: "Old" };
    expect(matchCommentInHunks(gone, shifted)).toEqual({ status: "missing" });
  });

  it("matches a previously added line that became context after commit", () => {
    const saved: ReviewComment = {
      id: "committed",
      scope: "uncommitted",
      path: "src/a.ts",
      line: 2,
      side: "new",
      lineKind: "add",
      quote: "+   const streak = next();",
      contextBefore: "export function update() {",
      contextAfter: "return streak;",
      text: "Guard null"
    };
    const branchHunks = hunksOf([
      "@@ -1,5 +1,5 @@",
      " // note",
      " export function update() {",
      "   const streak = next();",
      "   return streak;",
      "+  // trailing"
    ].join("\n"));
    expect(matchCommentInHunks(saved, branchHunks)).toMatchObject({ status: "matched", lineNo: 3, side: "new", confidence: "exact" });

    // Also matches when indentation changed around the line, using context.
    const reindented = hunksOf([
      "@@ -1,6 +1,6 @@",
      " export function update() {",
      "+  if (ready) {",
      "     const streak = next();",
      "     return streak;",
      "+  }",
      " }"
    ].join("\n"));
    expect(matchCommentInHunks(saved, reindented)).toMatchObject({ status: "matched", lineNo: 3, side: "new", confidence: "context" });
  });

  it("routes earlier-version comments across scopes after commit while reusing rename and protected checks (S16, F49)", () => {
    const pub = publication({
      uncommitted: uncommitted([], { checkout: "/wt/a" }),
      thread: { state: "ready", view: view("thread", [row("src/a.ts")]) },
      last: { state: "ready", runId: "r1", view: view("last", [row("src/a.ts")]) }
    });
    const afterCommit: ReviewComment = {
      id: "c1",
      scope: "uncommitted",
      checkout: "/wt/a",
      path: "src/a.ts",
      line: 4,
      side: "new",
      quote: "+ const x = 1;",
      text: "Rename x"
    };
    expect(resolveCommentRoute(afterCommit, pub, "uncommitted", false, "/wt/a")).toMatchObject({
      kind: "open",
      scope: "thread",
      path: "src/a.ts",
      renamedFrom: null,
      label: "Open in This thread"
    });

    // Follows renames explicitly.
    const renamedPub = publication({
      uncommitted: uncommitted([], { checkout: "/wt/a" }),
      thread: { state: "ready", view: view("thread", [{ ...row("src/b.ts"), oldPath: "src/a.ts", status: "R" }]) }
    });
    expect(resolveCommentRoute(afterCommit, renamedPub, "uncommitted", false, "/wt/a")).toMatchObject({
      kind: "open",
      scope: "thread",
      path: "src/b.ts",
      renamedFrom: "src/a.ts"
    });

    // Never bypasses protected or too-large files.
    const blockedPub = publication({
      uncommitted: uncommitted([], { checkout: "/wt/a" }),
      thread: { state: "ready", view: view("thread", [{ ...row("src/a.ts"), label: "Protected" }]) }
    });
    expect(resolveCommentRoute(afterCommit, blockedPub, "uncommitted", false, "/wt/a")).toMatchObject({
      kind: "blocked",
      label: "Protected"
    });

    // Never silently crosses into a different checkout (e.g. main folder).
    expect(resolveCommentRoute(afterCommit, pub, "uncommitted", true, "/repo/main")).toMatchObject({
      kind: "other-folder"
    });

    // After commit on a legacy thread (no This thread snapshot) before Branch loads, offer Check Branch.
    const lazyPub = publication({
      uncommitted: uncommitted([], { checkout: "/wt/a" }),
      thread: { state: "legacy", view: null },
      last: { state: "none", view: null },
      branch: undefined
    });
    expect(resolveCommentRoute(afterCommit, lazyPub, "uncommitted", false, "/wt/a")).toMatchObject({
      kind: "open",
      scope: "branch",
      label: "Check Branch"
    });
    // Once Branch is loaded and doesn't contain the file, say Not in current changes.
    const branchLoadedEmpty = publication({
      uncommitted: uncommitted([], { checkout: "/wt/a" }),
      thread: { state: "legacy", view: null },
      last: { state: "none", view: null },
      branch: { state: "ready", target: "main", view: view("branch", []) }
    });
    expect(resolveCommentRoute(afterCommit, branchLoadedEmpty, "uncommitted", false, "/wt/a")).toMatchObject({
      kind: "absent",
      reason: "Not in current changes"
    });
  });
});
