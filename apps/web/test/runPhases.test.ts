import { describe, expect, it } from "vitest";
import { buildLiveFileChips } from "../src/components/LiveFileChips.tsx";
import type { AgentActivityItem } from "../src/types.ts";
import { deriveRunPhaseState } from "../src/utils/runPhases.ts";

describe("deriveRunPhaseState", () => {
  it("progresses through recorded Claude-style sequences", () => {
    const seq: AgentActivityItem[] = [
      { kind: "thinking", title: "Planning changes" },
      { kind: "tool", title: "Read", detail: "apps/web/src/App.tsx", status: "done" },
      { kind: "tool", title: "TodoWrite", detail: "3 items", status: "done" },
      { kind: "tool", title: "Edit", detail: "apps/web/src/App.tsx", status: "done" },
      { kind: "tool", title: "Bash", detail: "npm test", status: "running" }
    ];
    const during = deriveRunPhaseState({ activity: seq, isRunning: true });
    expect(during.current).toBe("checking");
    expect(during.visited).toEqual(["understanding", "planning", "changing", "checking"]);
    expect(during.steps.find((s) => s.id === "changing")?.status).toBe("done");
    expect(during.steps.find((s) => s.id === "checking")?.status).toBe("current");
    expect(during.steps.find((s) => s.id === "done")?.status).toBe("pending");
  });

  it("progresses through recorded Antigravity sequences and settles to Done", () => {
    const seq: AgentActivityItem[] = [
      { kind: "tool", title: "read_file", detail: "math.mjs", status: "done" },
      { kind: "thinking", title: "Think through edge cases" },
      { kind: "tool", title: "edit_file", detail: "math.mjs", status: "done" },
      { kind: "tool", title: "run_command", detail: "npm test", status: "done" }
    ];
    const done = deriveRunPhaseState({ activity: seq, isRunning: false, isDone: true });
    expect(done.current).toBe("done");
    expect(done.steps.every((s) => s.status === "done")).toBe(true);
  });

  it("allows backwards transition Checking -> Changing while keeping earlier visited phases done", () => {
    const seq: AgentActivityItem[] = [
      { kind: "tool", title: "Read", detail: "a.ts", status: "done" },
      { kind: "tool", title: "Edit", detail: "a.ts", status: "done" },
      { kind: "tool", title: "Bash", detail: "npm test", status: "error" },
      { kind: "tool", title: "Edit", detail: "a.ts", status: "running" }
    ];
    const state = deriveRunPhaseState({ activity: seq, isRunning: true });
    expect(state.current).toBe("changing");
    expect(state.visited).toContain("checking");
    expect(state.steps.find((s) => s.id === "checking")?.status).toBe("done");
    expect(state.steps.find((s) => s.id === "changing")?.status).toBe("current");
  });

  it("stays on failed phase instead of Done when run ends with an error", () => {
    const seq: AgentActivityItem[] = [
      { kind: "tool", title: "read_file", detail: "a.ts", status: "done" },
      { kind: "tool", title: "run_command", detail: "npm run build", status: "error" }
    ];
    const errState = deriveRunPhaseState({
      activity: seq,
      isRunning: false,
      isDone: false,
      hasError: true
    });
    expect(errState.current).toBe("checking");
    expect(errState.steps.find((s) => s.id === "done")?.status).toBe("pending");
  });

  it("deduplicates worktree-prefixed edit details against repo-relative git status chips", () => {
    const res = buildLiveFileChips(
      [
        { kind: "tool", title: "edit_file", detail: "e353030d-5dd4-4180/math.mjs", status: "done" },
        { kind: "tool", title: "edit_file", detail: "e353030d-5dd4-4180/extra.mjs", status: "done" }
      ],
      [
        {
          path: "math.mjs",
          status: "M",
          staged: false,
          unstaged: true,
          untracked: false,
          additions: 8,
          deletions: 0
        }
      ]
    );
    expect(res.visible).toEqual([
      { path: "math.mjs", additions: 8, deletions: 0 },
      { path: "e353030d-5dd4-4180/extra.mjs", additions: 0, deletions: 0 }
    ]);
  });
});
