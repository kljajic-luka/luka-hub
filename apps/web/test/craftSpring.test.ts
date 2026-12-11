import { describe, expect, it } from "vitest";
import { springEasing, springPoint } from "../src/craft/spring.ts";

describe("Craft Lab spring", () => {
  it("starts at 0 and ends at 1", () => {
    const values = springEasing(0.16).slice("linear(".length, -1).split(", ").map(Number);
    expect(values[0]).toBe(0);
    expect(values.at(-1)).toBe(1);
  });

  it("bounce 0 never overshoots; bounce 0.3 does", () => {
    const max = (b: number) => Math.max(...Array.from({ length: 101 }, (_, i) => springPoint(b, i / 100)));
    expect(max(0)).toBeLessThanOrEqual(1);
    expect(max(0.3)).toBeGreaterThan(1.01);
  });

  it("writes a value the server accepts", () => {
    expect(springEasing(0.2)).toMatch(/^linear\([\d.,\s]+\)$/);
  });
});
