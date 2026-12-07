import { parseClaudeTodos } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import {
  getActiveTodoNarration,
  parsePlanTodos,
  summarizePlanTodos
} from "../src/utils/planChecklist.ts";

describe("planChecklist and TodoWrite parsing", () => {
  it("parses valid Claude TodoWrite items and filters invalid ones", () => {
    const parsed = parseClaudeTodos({
      todos: [
        { content: "Read sidebar code", status: "completed", activeForm: "Reading sidebar code" },
        { content: "Wire mini buddy", status: "in_progress", activeForm: "Let me wire the mini buddy" },
        { content: "Run tests", status: "pending" },
        { content: "   ", status: "pending" }
      ]
    });
    expect(parsed).toHaveLength(3);
    expect(parsed[1]?.status).toBe("in_progress");
  });

  it("summarizes completion counts as X of Y and derives first-person active narration", () => {
    const items = parsePlanTodos([
      { content: "Step 1", status: "completed" },
      { content: "Step 2", status: "completed" },
      { content: "Step 3", status: "completed" },
      { content: "Wire diff drawer", status: "in_progress", activeForm: "Wiring the diff drawer" },
      { content: "Check theme", status: "pending" },
      { content: "Build app", status: "pending" }
    ]);
    const summary = summarizePlanTodos(items);
    expect(summary.completed).toBe(3);
    expect(summary.total).toBe(6);
    expect(summary.label).toBe("3 of 6");
    expect(getActiveTodoNarration(items)).toBe("I'm wiring the diff drawer");
  });
});
