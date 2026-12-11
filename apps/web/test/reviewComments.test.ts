import { describe, expect, it } from "vitest";
import { commentAnchor, formatReviewComments, type ReviewComment } from "../src/utils/reviewComments.ts";

describe("review comments (ADR 0048 D4)", () => {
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
});
