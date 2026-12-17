import { describe, expect, it } from "vitest";
import type { AgentActivityItem, StreamEvent, ThreadMessage } from "../src/types.ts";
import {
  applyStreamEventToMessage,
  groupToolActivity,
  maskStreamingHubQuestions,
  upsertActivityItem
} from "../src/utils/streamReducer.ts";

function makeMsg(overrides: Partial<ThreadMessage> = {}): ThreadMessage {
  return {
    id: "m-1",
    threadId: "t-1",
    role: "assistant",
    agent: "antigravity",
    content: "",
    metadata: null,
    createdAt: "2026-12-06T18:00:00.000Z",
    ...overrides
  };
}

describe("streamReducer", () => {
  it("tracks the receipt time of activity events, including empty heartbeats from the run", () => {
    const types: StreamEvent["type"][] = [
      "run", "start", "route", "thinking", "tool", "delta", "narration", "todos", "context"
    ];
    let msg = makeMsg();
    for (const [index, type] of types.entries()) {
      msg = applyStreamEventToMessage(msg, { type, data: {} }, index + 1).msg;
      expect(msg.metadata?.lastEventAt).toBe(index + 1);
    }
    expect(applyStreamEventToMessage(msg, { type: "ping", data: {} }, 100).msg).toBe(msg);
  });

  it("groups adjacent inspections and preserves the order of mutations and thinking", () => {
    const items: AgentActivityItem[] = [
      { kind: "tool", title: "Read", detail: "src/app.ts" },
      { kind: "tool", title: "Grep", detail: "render" },
      { kind: "tool", title: "view_file", detail: "src/app.ts" },
      { kind: "tool", title: "Bash", detail: "git status --short" },
      { kind: "tool", title: "Bash", detail: "git diff && npm test" },
      { kind: "tool", title: "Edit", detail: "src/app.ts" },
      { kind: "thinking", title: "Check the result" },
      { kind: "tool", title: "Find", detail: "*.md" }
    ];
    const groups = groupToolActivity(items);
    expect(groups.map((group) => group.items.length)).toEqual([4, 1, 1, 1, 1]);
    expect(groups.map((group) => group.inspectionPaths))
      .toEqual([["src/app.ts"], undefined, undefined, undefined, []]);
  });

  it("updates a running tool in place to done/error with durationMs and outputPreview", () => {
    let items = upsertActivityItem(
      [],
      {
        text: "run_command",
        toolDetail: "npm test",
        toolId: "step-5",
        toolStatus: "running"
      },
      "tool"
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "step-5",
      kind: "tool",
      title: "run_command",
      detail: "npm test",
      status: "running"
    });

    items = upsertActivityItem(
      items,
      {
        text: "tool_result",
        toolId: "step-5",
        toolStatus: "done",
        toolDurationMs: 1450,
        toolOutput: "121 passed"
      },
      "tool"
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "step-5",
      kind: "tool",
      title: "run_command",
      detail: "npm test",
      status: "done",
      durationMs: 1450,
      outputPreview: "121 passed"
    });
  });

  it("handles 60+ tool items without freezing at 40 and rolls smoothly at maxItems", () => {
    let items = upsertActivityItem([], { text: "step_0", toolId: "0", toolStatus: "running" }, "tool");
    for (let i = 1; i <= 75; i += 1) {
      items = upsertActivityItem(
        items,
        { text: `step_${i}`, toolId: String(i), toolStatus: "running" },
        "tool",
        200
      );
    }
    expect(items).toHaveLength(76);
    expect(items.at(-1)?.title).toBe("step_75");

    // Rolling window trims oldest when exceeding maxItems
    let rolled = items;
    for (let i = 76; i < 210; i += 1) {
      rolled = upsertActivityItem(
        rolled,
        { text: `step_${i}`, toolId: String(i), toolStatus: "running" },
        "tool",
        200
      );
    }
    expect(rolled).toHaveLength(200);
    expect(rolled[0]?.title).toBe("step_10");
    expect(rolled.at(-1)?.title).toBe("step_209");
  });

  it("reduces route, start, context, git_dirty, tool, message, and done events", () => {
    let msg = makeMsg();

    let res = applyStreamEventToMessage(msg, {
      type: "route",
      data: { agentId: "antigravity", reason: "Explicit selection", model: "gemini-4-neon", effort: "high" }
    });
    msg = res.msg;
    expect(msg.metadata?.model).toBe("gemini-4-neon");
    expect(msg.metadata?.effort).toBe("high");

    res = applyStreamEventToMessage(msg, {
      type: "start",
      data: { model: "gemini-4-hydrogen" }
    });
    msg = res.msg;
    expect(msg.metadata?.model).toBe("gemini-4-hydrogen");

    res = applyStreamEventToMessage(msg, {
      type: "context",
      data: {
        agent: "antigravity",
        contextUsage: {
          usedTokens: 250_000,
          contextWindow: 1_000_000,
          outputTokens: 900,
          cacheReadTokens: 180_000,
          source: "antigravity"
        }
      }
    });
    msg = res.msg;
    expect(res.liveContextUsage).toMatchObject({
      usedTokens: 250_000,
      contextWindow: 1_000_000,
      cacheReadTokens: 180_000,
      agent: "antigravity"
    });

    res = applyStreamEventToMessage(msg, {
      type: "git_dirty",
      data: { workspaceId: "rhythm" }
    });
    expect(res.gitDirty).toBe(true);

    res = applyStreamEventToMessage(msg, {
      type: "tool",
      data: { text: "edit_file", toolDetail: "App.tsx", toolId: "t1", toolStatus: "running" }
    });
    msg = res.msg;
    res = applyStreamEventToMessage(msg, {
      type: "tool",
      data: { text: "edit_file", toolId: "t1", toolStatus: "done", toolDurationMs: 320 }
    });
    msg = res.msg;
    expect(msg.metadata?.activity).toHaveLength(1);
    expect(msg.metadata?.activity?.[0]).toMatchObject({ status: "done", durationMs: 320 });

    res = applyStreamEventToMessage(msg, {
      type: "message",
      data: { text: "First step." }
    });
    msg = res.msg;
    res = applyStreamEventToMessage(msg, {
      type: "message",
      data: { text: "Second step." }
    });
    msg = res.msg;
    expect(msg.content).toBe("First step.\n\nSecond step.");

    res = applyStreamEventToMessage(msg, {
      type: "done",
      data: { text: "Final summary.", worktreeBranch: "feat/polish" }
    });
    msg = res.msg;
    expect(msg.content).toBe("Final summary.");
    expect(res.worktreeBranch).toBe("feat/polish");
  });

  it("ignores impossible cumulative contextUsage readings in streamReducer", () => {
    const base: ThreadMessage = {
      id: "a1",
      threadId: "t1",
      role: "assistant",
      agent: "antigravity",
      content: "",
      metadata: null,
      createdAt: new Date().toISOString()
    };

    const res = applyStreamEventToMessage(base, {
      type: "context",
      data: {
        agent: "antigravity",
        contextUsage: {
          usedTokens: 15_935_878,
          contextWindow: 1_000_000,
          source: "antigravity"
        }
      }
    });
    expect(res.liveContextUsage).toBeUndefined();
    expect(res.msg.metadata?.contextUsage).toBeUndefined();
  });

  it("reconciles server messageId on done while keeping clientKey stable", () => {
    const localMsg = makeMsg({ id: "local-a-42", clientKey: "local-a-42", content: "Streaming" });
    const res = applyStreamEventToMessage(localMsg, {
      type: "done",
      data: {
        messageId: "db-uuid-777",
        text: "Final answer.",
        questions: [{ id: "q1", question: "Continue?", options: [{ label: "Yes" }, { label: "No" }] }]
      }
    });
    expect(res.msg.id).toBe("db-uuid-777");
    expect(res.msg.clientKey).toBe("local-a-42");
    expect(res.msg.metadata?.questions).toHaveLength(1);
    const completed = applyStreamEventToMessage(localMsg, { type: "done", data: {} },
      Date.parse(localMsg.createdAt) + 28_000);
    expect(completed.msg.metadata?.activityDurationMs).toBe(28_000);
  });

  it("masks partial and complete hub-questions JSON fences while streaming without false positives on normal code fences", () => {
    expect(maskStreamingHubQuestions("Intro text\n\n```hub", true)).toEqual({
      displayText: "Intro text",
      preparingQuestions: true
    });
    expect(maskStreamingHubQuestions('Intro text\n\n```hub-questions\n[{"id":"q1"', true)).toEqual({
      displayText: "Intro text",
      preparingQuestions: true
    });
    expect(
      maskStreamingHubQuestions(
        'Intro text\n\n```hub-questions\n[{"id":"q1"}]\n```',
        true
      )
    ).toEqual({
      displayText: "Intro text",
      preparingQuestions: true
    });

    // Regular code blocks like ```html or ```ts never trigger masking
    expect(maskStreamingHubQuestions("Example:\n```html\n<div>ok</div>", true)).toEqual({
      displayText: "Example:\n```html\n<div>ok</div>",
      preparingQuestions: false
    });

    const sample = "````md\n```hub-questions\nexample\n```\n````";
    expect(maskStreamingHubQuestions(sample, true)).toEqual({
      displayText: sample,
      preparingQuestions: false
    });
    const otherLanguage = "```hubble\ncontent";
    expect(maskStreamingHubQuestions(otherLanguage, true)).toEqual({
      displayText: otherLanguage,
      preparingQuestions: false
    });

    // When not streaming (post-done fallback for malformed JSON), content stays untouched
    const rawFallback = "Intro text\n```hub-questions\n{bad json\n```";
    expect(maskStreamingHubQuestions(rawFallback, false)).toEqual({
      displayText: rawFallback,
      preparingQuestions: false
    });
  });

  it("carries persona metadata when route switches a placeholder to grok and on pending", () => {
    let msg = makeMsg({ agent: "claude", metadata: null });

    msg = applyStreamEventToMessage(msg, {
      type: "route",
      data: {
        agentId: "grok",
        reason: "Explicit @grok-pm persona override",
        personaId: "grok-pm",
        personaHandle: "@grok-pm",
        personaRole: "Product Manager"
      }
    }).msg;

    expect(msg.agent).toBe("grok");
    expect(msg.metadata?.personaId).toBe("grok-pm");
    expect(msg.metadata?.personaHandle).toBe("@grok-pm");
    expect(msg.metadata?.personaRole).toBe("Product Manager");
    expect(msg.metadata?.routeReason).toBe("Explicit @grok-pm persona override");

    msg = applyStreamEventToMessage(msg, {
      type: "pending",
      data: {
        text: "Webhook triggered.",
        conversationId: "req-123",
        resultPath: ".hub/inbox/grok-req-123.md",
        packedPrompt: "packed",
        persona: {
          id: "grok-critic",
          handle: "@grok-critic",
          role: "Strategist & Critic"
        }
      }
    }).msg;

    expect(msg.content).toBe("Webhook triggered.");
    expect(msg.metadata?.pending).toBe(true);
    expect(msg.metadata?.grokRequestId).toBe("req-123");
    expect(msg.metadata?.personaId).toBe("grok-critic");
    expect(msg.metadata?.personaHandle).toBe("@grok-critic");
    expect(msg.metadata?.personaRole).toBe("Strategist & Critic");
  });
});

describe("reply event clock", () => {
  it("does not reset silence on bookkeeping or mistake a long tool for a silent one", () => {
    let msg = makeMsg();
    const send = (type: StreamEvent["type"], data: StreamEvent["data"], at: number) => {
      msg = applyStreamEventToMessage(msg, { type, data }, at).msg;
    };
    send("message", { text: "First" }, 100);
    expect(msg.metadata).toMatchObject({ lastModelEvent: "text", firstModelEventAt: 100 });
    send("tool", { text: "Bash", toolId: "exec", toolStatus: "running", toolDetail: "npm test" }, 200);
    for (const time of [40_000, 80_000, 120_000]) {
      send("thinking", { text: "." }, time);
      expect(msg.metadata?.lastModelEventAt).toBe(time);
      expect(msg.metadata?.activity?.[0]?.status).toBe("running");
    }
    for (const type of ["run", "narration", "context", "ping", "reconnecting", "route", "outputs", "delta", "thinking", "todos"] as const) {
      send(type, type === "narration" ? { text: "Still busy" } : {}, 179_000);
    }
    expect(msg.metadata?.lastModelEventAt).toBe(120_000);
    send("tool", { text: "tool_result", toolId: "exec", toolStatus: "done", toolDetail: "npm test", toolDurationMs: 180_000 }, 180_200);
    expect(msg.metadata).toMatchObject({ firstModelEventAt: 100, lastModelEventAt: 180_200, lastToolId: "exec", lastToolStatus: "done" });
    send("delta", { text: " 👋" }, 181_000);
    expect(msg.content).toBe("First 👋");
    expect(msg.metadata?.lastModelEvent).toBe("text");
  });

  it.each(["done", "error", "end"] as const)("clears the cue on %s before the view releases its streaming ID", type => {
    const { msg } = applyStreamEventToMessage(makeMsg(), { type, data: { status: "cancelled" } });
    expect(msg.metadata?.streamEnded).toBe(true);
  });
});
