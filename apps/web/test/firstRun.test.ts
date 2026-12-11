import { describe, expect, it } from "vitest";
import { examplePrompts, sampleTask, THREAD_CUE } from "../src/utils/firstRun.ts";

describe("first-run and empty states (ADR 0048 B5)", () => {
  it("teaches what a thread is and names the shortcut", () => {
    expect(THREAD_CUE).toBe("Threads are tasks you give an agent. Start one with ⌘N.");
  });

  it("gives each kind of project a read-only sample task and three examples", () => {
    for (const kind of ["repo", "scratch", "brain"] as const) {
      const task = sampleTask({ name: "Rhythm", kind });
      expect(task.title).toBeTruthy();
      expect(task.draft.length).toBeGreaterThan(40);
      expect(examplePrompts({ name: "Rhythm", kind })).toHaveLength(3);
    }
    expect(sampleTask({ name: "Rhythm", kind: "repo" }).draft).toMatch(/Rhythm[\s\S]*Don't change any files/);
  });
});
