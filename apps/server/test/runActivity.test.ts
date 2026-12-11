import { describe, expect, it } from "vitest";
import type { AgentActivityItem } from "@luka-ai-hub/core";
import { upsertRunActivity } from "../src/runs.js";

describe("saved run activity (ADR 0048 C1)", () => {
  it("times a thinking block from its first to its last chunk, so a reload still says Thought for Ns", () => {
    const list: AgentActivityItem[] = [];
    upsertRunActivity(list, { type: "thinking", text: "Check the" }, 200, 5_000);
    upsertRunActivity(list, { type: "thinking", text: " workflow" }, 200, 17_250);
    upsertRunActivity(list, { type: "tool", text: "Read", toolId: "a", toolDetail: "ci.yml", toolStatus: "running" }, 200, 18_000);
    upsertRunActivity(list, { type: "thinking", text: "Now edit" }, 200, 19_000);
    expect(list[0]).toEqual({ kind: "thinking", title: "Check the workflow", startedAt: 5_000, durationMs: 12_250 });
    expect(list[2]).toEqual({ kind: "thinking", title: "Now edit", startedAt: 19_000 });
  });
});
