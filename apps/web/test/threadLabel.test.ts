import { describe, expect, it } from "vitest";
import { compactThreadLabel, compactThreadLabels } from "../src/utils/threadLabel.ts";

describe("compact thread names (ADR 0079 decision 1)", () => {
  it("drops a spoken request, trailing punctuation and the project's own name", () => {
    expect(compactThreadLabel({ title: "Can you make logging feel effortless at 3 a.m.?", titleSource: "prompt" })).toBe("Make logging feel effortless at 3 a.m");
    expect(compactThreadLabel({ title: "Please, could you fix the sync crash", titleSource: "prompt" })).toBe("Fix the sync crash");
    expect(compactThreadLabel({ title: "Implement Luka Hub Session 13 decisions", titleSource: "model" }, "Luka Hub")).toBe("Implement Session 13 decisions");
    expect(compactThreadLabel({ title: "I want to add the Rhythm streak card", titleSource: "prompt" }, "Rhythm")).toBe("Add the streak card");
  });

  it("keeps identifiers, numbers and code words exactly", () => {
    expect(compactThreadLabel({ title: "npm audit fails on CI", titleSource: "prompt" })).toBe("npm audit fails on CI");
    expect(compactThreadLabel({ title: "Fix PR #372 in apps/web/src/App.tsx", titleSource: "model" })).toBe("Fix PR #372 in apps/web/src/App.tsx");
    expect(compactThreadLabel({ title: "ADR 0079 dock decisions", titleSource: "model" })).toBe("ADR 0079 dock decisions");
  });

  it("writes product names with their small first letter", () => {
    expect(compactThreadLabel({ title: "IPhone Calm default", titleSource: "model" })).toBe("iPhone Calm default");
    expect(compactThreadLabel({ title: "iphone audit status lines", titleSource: "prompt" })).toBe("iPhone audit status lines");
    expect(compactThreadLabel({ title: "macos window restore", titleSource: "prompt" })).toBe("macOS window restore");
  });

  it("keeps Luka's own rename exactly, and falls back to the title when nothing is left", () => {
    expect(compactThreadLabel({ title: "can you?", titleSource: "manual" })).toBe("can you?");
    expect(compactThreadLabel({ title: "Please?", titleSource: "prompt" })).toBe("Please");
    expect(compactThreadLabel({ title: "Rhythm", titleSource: "model" }, "Rhythm")).toBe("Rhythm");
    expect(compactThreadLabel({ title: "Rhythm tests", titleSource: "model" }, "Rhythm")).toBe("Rhythm tests");
  });

  it("is stable: the same title always gives the same name", () => {
    const t = { title: "Hey, let's plan the release checklist.", titleSource: "prompt" as const };
    expect(compactThreadLabel(t)).toBe(compactThreadLabel({ ...t }));
    expect(compactThreadLabel(t)).toBe("Plan the release checklist");
  });

  it("gives two different titles that would read the same their full titles back", () => {
    const labels = compactThreadLabels([
      { id: "a", title: "Fix login", titleSource: "model" },
      { id: "b", title: "Please fix login", titleSource: "prompt" },
      { id: "c", title: "Can you write the tests?", titleSource: "prompt" }
    ]);
    expect(labels.get("a")).toBe("Fix login");
    expect(labels.get("b")).toBe("Please fix login");
    expect(labels.get("c")).toBe("Write the tests");
  });
});
