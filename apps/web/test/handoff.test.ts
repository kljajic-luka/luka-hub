import { afterEach, describe, expect, it, vi } from "vitest";
import { handOffReply, type HandoffTurn } from "../src/utils/handoff.ts";

const message = { content: "Step one, then step two.", agent: "claude", metadata: {} };
const thread = { id: "t1", workspaceId: "global", mode: "ask" as const };

afterEach(() => vi.unstubAllGlobals());

describe("handOffReply", () => {
  it.each(["claude", "antigravity", "grok", "persona"])("runs %s exactly once", async (target) => {
    // Any request besides the streamed turn would be a second run of the target.
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const turns: HandoffTurn[] = [];

    await handOffReply({
      message,
      thread,
      targetAgent: target,
      runTurn: async (turn) => {
        turns.push(turn);
        return {};
      },
      onHandedOff: () => undefined
    });

    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      agent: target,
      threadId: "t1",
      mode: "ask",
      explicitTarget: true,
      promptText: "Handed off from claude:\n\nStep one, then step two."
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("confirms only a coding agent or Grok hand off that succeeded", async () => {
    const confirmed: string[] = [];
    const run = (targetAgent: string, error?: string) =>
      handOffReply({
        message,
        thread,
        targetAgent,
        runTurn: async () => ({ error }),
        onHandedOff: (label) => confirmed.push(label)
      });

    await run("antigravity");
    await run("claude", "Run stopped");
    await run("persona");

    expect(confirmed).toEqual(["antigravity"]);
  });
});
