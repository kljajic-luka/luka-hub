import { describe, expect, it } from "vitest";
import { rubberBand, shouldDismissSheet } from "../src/utils/sheetDrag.ts";

describe("sheet drag", () => {
  it("follows the finger downwards and resists upwards", () => {
    expect(rubberBand(40)).toBe(40);
    expect(rubberBand(0)).toBe(0);
    const up = rubberBand(-200);
    expect(up).toBeLessThan(0);
    expect(up).toBeGreaterThan(-60);
    expect(Math.abs(rubberBand(-20))).toBeLessThan(20);
  });

  it("closes on a long drag or a quick flick, not on a nudge", () => {
    expect(shouldDismissSheet(180, 0, 700)).toBe(true);
    expect(shouldDismissSheet(150, 0, 700)).toBe(false);
    expect(shouldDismissSheet(60, 0, 700)).toBe(false);
    expect(shouldDismissSheet(30, 0.9, 700)).toBe(true);
    expect(shouldDismissSheet(10, 2, 700)).toBe(false);
    expect(shouldDismissSheet(-80, 3, 700)).toBe(false);
    expect(shouldDismissSheet(75, 0, 200)).toBe(true);
  });
});
