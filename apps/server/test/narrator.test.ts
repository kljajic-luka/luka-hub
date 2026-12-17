import type { AgentActivityItem, AgentAdapter, AgentEvent, AgentRequest, AgentResponse } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { resolveFlashNarratorModel, type BtwModelCatalog } from "../src/btw.js";
import {
  buildFallbackRunSummary,
  buildNarratorPrompt,
  cleanServerNarration,
  createRunNarrator,
  deriveNarratorPhase,
  extractRunChecks,
  summarizeCompletedRun
} from "../src/narrator.js";
import { RunManager, upsertRunActivity } from "../src/runs.js";

class MockAgyAdapter implements AgentAdapter {
  readonly id = "antigravity";
  readonly displayName = "Antigravity";
  readonly capabilities = ["chat"] as const;
  readonly stub = false;
  readonly mode = "plan";
  calls: AgentRequest[] = [];
  nextText = "I'm reading the sidebar code to see how it collapses.";
  nextError?: string;
  delayMs = 0;

  async available(): Promise<boolean> {
    return true;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    this.calls.push(req);
    if (this.delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.delayMs);
        req.signal?.addEventListener("abort", () => {
          clearTimeout(t);
          reject(new Error("aborted"));
        });
      });
    }
    if (this.nextError) {
      return { agent: "antigravity", text: "", error: this.nextError };
    }
    return { agent: "antigravity", text: this.nextText };
  }

  async *stream(): AsyncIterable<AgentEvent> {
    // Not used in narrator unit tests
  }

  async handoff(): Promise<AgentResponse> {
    return { agent: "antigravity", text: "" };
  }
}

describe("server Gemini Flash narrator", () => {
  it("keeps a failed scope when all previews roll off and resolves its retry by id", () => {
    const items: AgentActivityItem[] = [];
    const tool = (id: string, status: string, detail?: string) => upsertRunActivity(items, {
      type: "tool", text: detail ? "Bash" : "tool_result", toolId: id, toolDetail: detail, toolStatus: status
    }, 2);
    tool("1", "error", "npm test -- web");
    tool("2", "error", "npm run lint");
    tool("3", "running", "npm test -- web");
    tool("4", "done", "npm test -- api");
    expect(items).toHaveLength(2);
    expect(extractRunChecks(items)).toContainEqual({ label: "Tests", status: "failed" });
    tool("3", "done");
    expect(extractRunChecks(items)).toEqual(expect.arrayContaining([
      { label: "Tests", status: "passed" }, { label: "Lint", status: "failed" }
    ]));
  });

  it("picks flash/lite if in catalog, else lightest non-orchestrator Gemini at lowest effort", () => {
    const withFlash: BtwModelCatalog = {
      models: [
        { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "high"] },
        { id: "gemini-3-flash", label: "Gemini 3 Flash", efforts: [] }
      ]
    };
    expect(resolveFlashNarratorModel(withFlash)).toEqual({
      model: "gemini-3-flash",
      label: "Gemini 3 Flash"
    });

    const realAgyCatalog: BtwModelCatalog = {
      models: [
        { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] },
        { id: "gemini-4-carbon", label: "Gemini 4 Carbon", efforts: ["low", "medium", "high"] },
        { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"] },
        { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)", efforts: [] }
      ]
    };
    expect(resolveFlashNarratorModel(realAgyCatalog)).toEqual({
      model: "gemini-4-hydrogen",
      effort: "low",
      label: "Gemini 4 Hydrogen · low"
    });

    expect(resolveFlashNarratorModel(undefined)).toEqual({});
  });

  it("cleans narration to one concise first-person sentence without emoji or commands", () => {
    expect(cleanServerNarration('"Let me check the sidebar." ✨')).toBe("I'm checking the sidebar.");
    expect(cleanServerNarration("Sorry, I cannot help with that.")).toBeNull();
    const prompt = buildNarratorPrompt({
      userRequest: "Make the sidebar collapsible",
      stepsText: "1. Read WorkspaceSidebar.tsx [done]",
      latestSentence: "Checking width classes"
    });
    expect(prompt).toContain("Make the sidebar collapsible");
    expect(prompt).toContain("Read WorkspaceSidebar.tsx");
    expect(prompt).toContain("Checking width classes");
  });

  it("derives narrator phases from activity items", () => {
    expect(deriveNarratorPhase([{ kind: "tool", title: "Read", detail: "a.ts" }])).toBe("understanding");
    expect(deriveNarratorPhase([{ kind: "thinking", title: "Planning" }])).toBe("planning");
    expect(deriveNarratorPhase([{ kind: "tool", title: "Edit", detail: "a.ts" }])).toBe("changing");
    expect(
      deriveNarratorPhase([{ kind: "tool", title: "Bash", detail: "npm test" }])
    ).toBe("checking");
  });

  it("emits SSE narration once per step batch, skips duplicates, times out safely, and saves on RunManager", async () => {
    const adapter = new MockAgyAdapter();
    const emitted: Array<{ runId: string; text: string; phase: string; at: string }> = [];
    let clock = 10_000;

    const narrator = createRunNarrator({
      getRunId: () => "run-123",
      userRequest: "Add sidebar collapse",
      workspaceName: "luka-hub",
      cwd: "/tmp",
      antigravityAdapter: adapter,
      emitNarration: (p) => emitted.push(p),
      now: () => clock,
      intervalMs: 25_000,
      phaseCooldownMs: 5_000
    });

    narrator.notifyActivity([{ kind: "tool", title: "Read", detail: "WorkspaceSidebar.tsx", status: "running" }], "");
    await new Promise((r) => setTimeout(r, 20));
    expect(adapter.calls).toHaveLength(1);
    expect(adapter.calls[0]?.sideQuestion).toBe(true);
    expect(adapter.calls[0]?.executionMode).toBe("ask");
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.phase).toBe("understanding");

    // No new steps: should not re-call even after time passes.
    clock += 30_000;
    narrator.notifyActivity([{ kind: "tool", title: "Read", detail: "WorkspaceSidebar.tsx", status: "running" }], "");
    await new Promise((r) => setTimeout(r, 20));
    expect(adapter.calls).toHaveLength(1);

    // Phase change with new edit step triggers update.
    clock += 10_000;
    adapter.nextText = "I'm updating the sidebar width classes.";
    narrator.notifyActivity(
      [
        { kind: "tool", title: "Read", detail: "WorkspaceSidebar.tsx", status: "done" },
        { kind: "tool", title: "Edit", detail: "WorkspaceSidebar.tsx", status: "running" }
      ],
      ""
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(adapter.calls).toHaveLength(2);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.phase).toBe("changing");

    narrator.stop();

    // RunManager persists narration in snapshot and state.
    const runs = new RunManager();
    let release!: () => void;
    const snap = runs.start({ threadId: "t-1", workspaceId: "ws-1", agent: "claude" }, async (emit) => {
      emit("narration", {
        runId: "r-1",
        text: "I'm reading the sidebar code.",
        phase: "understanding",
        at: "2026-12-07T12:00:00.000Z"
      });
      await new Promise<void>((r) => {
        release = r;
      });
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(runs.get(snap.id)?.latestNarration?.text).toBe("I'm reading the sidebar code.");
    expect(runs.getWithState(snap.id)?.state.narrations).toHaveLength(1);
    release();
  });

  it("handles narrator timeouts cleanly without throwing or retrying", async () => {
    const adapter = new MockAgyAdapter();
    adapter.delayMs = 500;
    const warnings: string[] = [];
    const emitted: unknown[] = [];

    const narrator = createRunNarrator({
      getRunId: () => "run-timeout",
      userRequest: "Test timeout",
      workspaceName: "hub",
      cwd: "/tmp",
      antigravityAdapter: adapter,
      emitNarration: (p) => emitted.push(p),
      timeoutMs: 30,
      logWarn: (m) => warnings.push(m)
    });

    narrator.notifyActivity([{ kind: "tool", title: "Read", detail: "a.ts", status: "running" }], "");
    await new Promise((r) => setTimeout(r, 120));
    narrator.stop();

    expect(emitted).toHaveLength(0);
    expect(adapter.calls).toHaveLength(1);
    expect(warnings.length).toBeGreaterThanOrEqual(1);
  });

  it("summarizes qualifying completed runs and skips trivial read-only turns", async () => {
    const adapter = new MockAgyAdapter();
    adapter.nextText =
      "I added the helper in math.mjs and unit tests in math.test.mjs. All checks passed.";

    const skipped = await summarizeCompletedRun({
      getAntigravityAdapter: () => adapter,
      userRequest: "Read math.mjs",
      finalResponseText: "Done reading.",
      activity: [{ kind: "tool", title: "read_file", detail: "math.mjs", status: "done" }],
      changedFiles: []
    });
    expect(skipped).toBeNull();

    const summary = await summarizeCompletedRun({
      getAntigravityAdapter: () => adapter,
      userRequest: "Add helper",
      finalResponseText: "Added it.",
      activity: [
        { kind: "tool", title: "edit_file", detail: "math.mjs", status: "done" },
        { kind: "tool", title: "run_command", detail: "npm test", status: "done" }
      ],
      changedFiles: [
        { path: "math.mjs", status: "M", staged: false, unstaged: true, untracked: false, additions: 5, deletions: 1 }
      ]
    });
    expect(summary?.source).toBe("flash");
    expect(summary?.summary).toContain("math.test.mjs");
    expect(summary?.checks).toEqual([{ label: "Tests", status: "passed" }]);
    expect(summary?.files[0]?.path).toBe("math.mjs");

    // Fallback path when Antigravity is unavailable
    const fallback = await summarizeCompletedRun({
      getAntigravityAdapter: () => undefined,
      userRequest: "Add helper",
      finalResponseText: "Added it.",
      activity: [{ kind: "tool", title: "run_command", detail: "npm run typecheck", status: "error" }],
      changedFiles: [
        { path: "math.mjs", status: "M", staged: false, unstaged: true, untracked: false, additions: 3, deletions: 0 }
      ]
    });
    expect(fallback?.source).toBe("rules");
    expect(fallback?.summary).toContain("math.mjs");
    const failed = { kind: "tool", title: "Bash", detail: "npm test -- api", status: "error" } as const;
    expect(extractRunChecks([{ ...failed, detail: "echo test" }, { ...failed, status: "running" }])).toEqual([]);
    expect(extractRunChecks([failed, { ...failed, status: "running" },
      { ...failed, detail: "npm test -- web", status: "done" }])).toEqual([{ label: "Tests", status: "failed" }]);
    expect(extractRunChecks([failed, { ...failed, status: "done" }])).toEqual([{ label: "Tests", status: "passed" }]);
    expect(extractRunChecks([{ kind: "tool", title: "Bash", detail: "npm run lint", status: "done" }])).toEqual([
      { label: "Lint", status: "passed" }
    ]);
    expect(
      buildFallbackRunSummary({
        changedFiles: [],
        checks: [{ label: "Tests", status: "passed" }],
        stepCount: 8,
        userRequest: "Investigate"
      })
    ).toContain("All checks passed");
  });

  it("says which lines a summary could not count", () => {
    const file = (path: string, label?: string) => ({ path, status: "M" as const, staged: false, unstaged: true, untracked: false, additions: label ? 0 : 3, deletions: 0, label });
    const summary = (...changedFiles: ReturnType<typeof file>[]) => buildFallbackRunSummary({ changedFiles, checks: [], stepCount: 1, userRequest: "Edit" });
    expect(summary(file("a"), file(".env.example", "Protected"))).toContain("(3 lines added, 0 removed, not counting 1 unread file)");
    expect(summary(file(".env.example", "Protected"))).toContain("(lines not counted)");
  });
});

it("resumes the model clock and last tool identity without counting narration", async () => {
  const runs = new RunManager();
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const snap = runs.start({ threadId: "t", workspaceId: "ws", agent: "claude" }, async emit => {
    emit("delta", { text: "Checking." });
    emit("tool", { text: "Bash", toolId: "a", toolDetail: "npm test", toolStatus: "running" });
    emit("narration", { text: "Checking the files" });
    await hold;
  });
  try {
    await Promise.resolve();
    const state = runs.getWithState(snap.id)?.state;
    expect(state?.partialText).toBe("Checking.");
    expect(state?.progress).toMatchObject({
      lastModelEvent: "tool", lastToolId: "a", lastToolStatus: "running", lastModelEventAt: expect.any(Number)
    });
  } finally {
    release();
  }
});
