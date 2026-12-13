import { describe, expect, it } from "vitest";
import {
  computeHeavySendApprovalKey,
  formatPageRange,
  normalizeAttachmentSelection,
  parsePageRange,
  selectedPages,
  withSelectedPages
} from "../src/attachments.js";

describe("page choices (PR 11)", () => {
  it("reads and writes page lists", () => {
    expect(parsePageRange("2, 4")).toEqual([2, 4]);
    expect(parsePageRange(" 7,2-4 , 3 ")).toEqual([2, 3, 4, 7]);
    expect(parsePageRange("2–3")).toEqual([2, 3]);
    for (const bad of ["", "0", "4-2", "2,", "a", "2-", "-2", "1.5", "1-99999", "2 4"]) expect(parsePageRange(bad), bad).toBeNull();
    expect(formatPageRange([7, 2, 3, 4, 4, 9, 10])).toBe("2-4, 7, 9, 10");
    expect(formatPageRange([])).toBe("");
    for (const text of ["1", "2, 4", "1-3, 8, 9, 20-30"]) expect(formatPageRange(parsePageRange(text)!)).toBe(text);
  });

  it("takes pages from either form, and refuses on the way to a send what it cannot trust", () => {
    expect(selectedPages({ pages: [4, 2, 4] })).toEqual([2, 4]);
    expect(selectedPages({ pageRange: "2-3" })).toEqual([2, 3]);
    expect(selectedPages({ resizePreset: "compact" })).toBeNull();
    expect(normalizeAttachmentSelection({ pages: [2, 4], pageRange: "2, 4" })).toEqual({ pages: [2, 4], pageRange: "2, 4" });
    expect(() => normalizeAttachmentSelection({ pages: [2], pageRange: "3" })).toThrow(/different pages/);
    expect(() => normalizeAttachmentSelection({ pageRange: "all" })).toThrow(/must look like/);
    expect(() => normalizeAttachmentSelection({ pages: Array.from({ length: 501 }, (_, i) => i + 1) })).toThrow(/at most 500/);
    // A draft keeps what it was given, so the send can refuse it instead of sending everything.
    expect(normalizeAttachmentSelection({ pageRange: "all" }, false)).toEqual({ pageRange: "all" });
  });

  it("changes only the pages of a selection", () => {
    expect(withSelectedPages({ mode: "extract", pages: [1] }, [4, 2])).toEqual({ pageRange: "2, 4", mode: "extract" });
    expect(withSelectedPages({ pageRange: "2" }, null)).toBeNull();
    const scattered = Array.from({ length: 80 }, (_, i) => i * 2 + 1);
    expect(withSelectedPages(null, scattered)).toEqual({ pages: scattered });
    const key = (selection: ReturnType<typeof withSelectedPages>) => computeHeavySendApprovalKey({ engine: "claude", items: [{ attachmentId: "att_12345678", selection }] });
    expect(key(withSelectedPages(null, [2]))).not.toBe(key(null));
  });
});
