import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../src/utils/diffParse.ts";
import { BLOCK_LINES, blocksOf, estimateHeight, hunkLabel, nearestKey, rowLabel, totalsLabel, totalsText } from "../src/utils/reviewRows.ts";
import { row } from "./changesFixture.ts";

/** What the review draws (ADR 0058, slice 4). */
const diff = (hunks: string[]) => parseUnifiedDiff(`diff --git a/x b/x\n--- a/x\n+++ b/x\n${hunks.join("\n")}`)[0]!.hunks;
const added = (n: number) => `@@ -0,0 +1,${n} @@\n${Array.from({ length: n }, (_, i) => `+line ${i}`).join("\n")}`;

describe("blocks", () => {
  it("keeps every line once and in order, in one and two columns", () => {
    const mixed = `@@ -1,200 +1,200 @@\n${Array.from({ length: 200 }, (_, i) => `-old ${i}\n+new ${i}`).join("\n")}`;
    const hunks = diff([added(1000), mixed]);
    for (const split of [false, true]) {
      const blocks = blocksOf(hunks, split);
      expect(blocks.map((b) => b.index)).toEqual(blocks.map((_, i) => i));
      expect(Math.max(...blocks.map((b) => b.lines))).toBeLessThanOrEqual(BLOCK_LINES + 1);
      const lines = blocks.flatMap((b) => b.segments.flatMap((s) => s.rows.flatMap((r) => ("kind" in r ? [r] : [r.left, r.right]))));
      expect(new Set(lines.filter(Boolean)).size).toBe(hunks.reduce((n, h) => n + h.lines.length, 0));
      // One header per hunk, always with lines under it.
      expect(blocks.flatMap((b) => b.segments).filter((s) => s.first)).toHaveLength(2);
      expect(blocks.flatMap((b) => b.segments).every((s) => s.rows.length > 0)).toBe(true);
    }
  });

  it("bounds a file of many tiny hunks and handles none at all", () => {
    const tiny = Array.from({ length: 500 }, (_, i) => `@@ -${i * 10 + 1} +${i * 10 + 1} @@\n+x`);
    expect(Math.max(...blocksOf(diff(tiny), false).map((b) => b.segments.length))).toBeLessThanOrEqual(BLOCK_LINES / 2);
    expect(blocksOf([], false)).toEqual([]);
  });

  it("guesses a height from the wrapped text", () => {
    const [block] = blocksOf(diff([`@@ -0,0 +1,2 @@\n+short\n+${"x".repeat(95)}`]), false);
    expect(estimateHeight(block!, { lineHeight: 10, headerHeight: 24, columns: 40 })).toBe(24 + 10 + 30);
  });
});

it("returns to the same row, else the closest one after it, else before it", () => {
  const before = ["a", "b", "c", "d"];
  expect(nearestKey(before, "b", new Set(["a", "b"]))).toBe("b");
  expect(nearestKey(before, "b", new Set(["a", "c", "new"]))).toBe("c");
  expect(nearestKey(before, "c", new Set(["a", "b"]))).toBe("b");
  expect(nearestKey(before, "a", new Set(["new"]))).toBeNull();
});

it("says rows, totals and hunks in words", () => {
  expect(rowLabel({ ...row("src/a.ts", 1, 2), row: { status: "M", label: null } })).toBe("Modified src/a.ts, 1 addition, 2 deletions");
  expect(rowLabel({ path: "b", oldPath: "a", row: { status: "R", label: "Renamed" }, additions: 0, deletions: 0 })).toBe("Renamed a to b, no text changes");
  expect(totalsLabel({ files: [1], totalAdditions: 3, totalDeletions: 1 })).toBe("1 file, 3 additions, 1 deletion");
  const unread = { label: "Protected" };
  expect(rowLabel({ ...row(".env.example", 0, 0), row: { status: "M", label: "Protected" } })).toBe("Modified .env.example, Protected");
  expect(rowLabel({ ...row(".env.example", 0, 0), row: { status: "M", label: "Protected", uncertain: true } })).toBe("May have changed .env.example, Protected");
  expect(totalsLabel({ files: [{ label: null }, unread], totalAdditions: 3, totalDeletions: 0 })).toBe("2 files, 3 additions, 0 deletions, partial, 1 file not counted");
  // Nothing was counted, so no zero is claimed.
  expect(totalsLabel({ files: [unread], totalAdditions: 0, totalDeletions: 0 })).toBe("1 file, partial, 1 file not counted");
  expect([totalsText([{ label: "Binary" }], 0, 0), totalsText([{}, { label: "Too large" }], 3, 1), totalsText([unread], 0, 0)])
    .toEqual(["+0 −0", "+3 −1, partial", "not counted"]);
  const [hunk] = diff(["@@ -10,3 +10,4 @@ function x()\n one\n-two\n+2\n+3\n four"]);
  expect(hunkLabel(hunk!)).toBe("Lines 10 to 13, 2 added, 1 removed");
});
