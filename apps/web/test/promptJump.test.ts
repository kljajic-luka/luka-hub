import { describe, expect, it } from "vitest";
import { adjacentPrompt, currentPrompt, promptPreview } from "../src/utils/promptJump.ts";

describe("prompt jumping", () => {
  it("steps past the prompt that is already at rest", () => {
    expect(adjacentPrompt([-600, 16, 700], "previous")).toBe(0);
    expect(adjacentPrompt([-600, 16, 700], "next")).toBe(2);
  });

  it("reports when there is nothing further", () => {
    expect(adjacentPrompt([16, 700], "previous")).toBe(-1);
    expect(adjacentPrompt([-900, 16], "next")).toBe(-1);
    expect(adjacentPrompt([], "next")).toBe(-1);
  });

  it("marks the last prompt in the upper third as current", () => {
    expect(currentPrompt([-500, 100, 500], 900)).toBe(1);
    expect(currentPrompt([400, 800], 900)).toBe(0);
  });

  it("flattens and clips previews", () => {
    expect(promptPreview("  fix\n\nthe   scroll ")).toBe("fix the scroll");
    expect(promptPreview("a".repeat(200))).toHaveLength(90);
  });
});
