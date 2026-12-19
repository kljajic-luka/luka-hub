import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageList } from "../src/components/MessageList.tsx";
import type { AgentActivityItem, ThreadMessage } from "../src/types.ts";
import { applyStreamEventToMessage, upsertActivityItem } from "../src/utils/streamReducer.ts";
import {
  activityLine,
  classifyStep,
  DENSITIES,
  formatSpan,
  nextDensity,
  readDensity,
  runFooterParts,
  toolName,
  summarizeActivity,
  thoughtLabel,
  writeDensity,
  type Density
} from "../src/utils/turnAnatomy.ts";
// @ts-expect-error plain JS fixture shared with the QA hub
import { FORTY_TOOL_PROSE, fortyToolActivity, fortyToolMetadata } from "../../../ops/qa/fixtures/turnFixtures.mjs";

function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

function renderTurn(density: Density, metadata: ThreadMessage["metadata"], content = FORTY_TOOL_PROSE.join("\n\n"), live = false) {
  const msgs: ThreadMessage[] = [
    { id: "u1", threadId: "t1", role: "user", content: "CI misses the cache on every run. Can you find out why?", createdAt: "2026-12-11T10:00:00.000Z" } as ThreadMessage,
    { id: "a1", threadId: "t1", role: "assistant", agent: "claude", content, createdAt: "2026-12-11T10:04:12.000Z", metadata } as ThreadMessage
  ];
  return renderToStaticMarkup(createElement(MessageList, {
    messages: msgs,
    density,
    calm: live,
    pendingGrokRequests: [],
    personas: [],
    busy: false,
    streamingMessageId: live ? "a1" : null,
    preserveAnchorDuringToggle: (_p: HTMLElement | null, toggle: () => void) => toggle(),
    onHandoff: async () => undefined,
    onCaptureFromMessage: async () => undefined,
    onSubmitGrokReply: async () => undefined,
    onOpenFileDiff: () => undefined,
    onOpenOutput: () => undefined,
    onAnswerQuestions: async () => undefined
  }));
}

/** Substring checks that don't print 30 kB of markup on failure. */
function has(html: string, text: string, label = "") {
  expect(html.includes(text), `${label} missing: ${text}`).toBe(true);
}
function hasNot(html: string, text: string) {
  expect(html.includes(text), `unexpected: ${text}`).toBe(false);
}

/** Collapsed rows (thought, activity, failed, edits) that render above the reply's prose. */
function rowsAboveProse(html: string): string[] {
  const before = html.slice(0, html.indexOf(FORTY_TOOL_PROSE[0]));
  return [...before.matchAll(/data-turn-row="(\w+)"/g)].map((m) => m[1]!);
}

describe("turn anatomy (ADR 0048 C1)", () => {
  it("summarizes 40 tool calls into one line", () => {
    const s = summarizeActivity(fortyToolActivity() as AgentActivityItem[]);
    expect(s.toolCount).toBe(40);
    expect(activityLine(s)).toBe("Explored 16 files, 16 searches · Ran 6 commands · Edited 2 files");
    expect(thoughtLabel(s, false)).toBe("Thought for 12s");
    expect(thoughtLabel(s, true)).toBe("Thinking…");
  });

  it("classifies tools: git inspection is exploring, plan updates are not steps", () => {
    expect(classifyStep({ kind: "tool", title: "Bash", detail: "git diff --stat" })).toBe("search");
    expect(classifyStep({ kind: "tool", title: "Bash", detail: "git diff > out.txt" })).toBe("command");
    expect(classifyStep({ kind: "tool", title: "TodoWrite" })).toBe("plan");
    expect(classifyStep({ kind: "tool", title: "MultiEdit", detail: "a.ts" })).toBe("edit");
    expect(classifyStep({ kind: "tool", title: "write_file", detail: "a.ts" })).toBe("edit");
    expect(classifyStep({ kind: "tool", title: "WebFetch" })).toBe("web");
    expect(summarizeActivity([{ kind: "tool", title: "TodoWrite" }]).toolCount).toBe(0);
  });

  it("renders a 40-tool turn with at most 3 collapsed rows above the reply in Normal", () => {
    const html = renderTurn("normal", fortyToolMetadata());
    expect(rowsAboveProse(html)).toEqual(["edits"]);
    hasNot(html, "Thought for 12s");
    hasNot(html, "Explored 16 files, 16 searches · Ran 6 commands · Edited 2 files");
    // Folded: no individual step is in the markup.
    hasNot(html, "cacheKey|hashFiles 3");
  });

  it("never hides an assistant paragraph in any density", () => {
    for (const density of DENSITIES) {
      const html = renderTurn(density, fortyToolMetadata());
      for (const paragraph of FORTY_TOOL_PROSE) has(html, paragraph, density);
    }
  });

  it("Summary hides the activity rows, Verbose opens them", () => {
    const summary = renderTurn("summary", fortyToolMetadata());
    expect(rowsAboveProse(summary)).toEqual(["edits"]);
    const verbose = renderTurn("verbose", fortyToolMetadata());
    has(verbose, "cacheKey|hashFiles 3");
    has(verbose, "Hash only the lockfile so CI hits the cache.");
  });

  it("keeps a failed step visible while the group is folded", () => {
    const meta = fortyToolMetadata();
    const activity = meta.activity as AgentActivityItem[];
    const npmTest = activity.find((a) => a.detail === "npm test")!;
    npmTest.status = "error";
    for (const density of DENSITIES) {
      has(renderTurn(density, meta), "npm test failed", density);
    }
    expect(rowsAboveProse(renderTurn("normal", meta))).toEqual(["edits"]);
  });

  it("only suppresses a known empty search", () => {
    const s = renderTurn("normal", { activity: [{ id: "g", kind: "tool", title: "Grep", detail: "nothing", status: "error", outputPreview: "No matches" }] });
    hasNot(s, 'data-turn-row="failed"');
    has(renderTurn("normal", { activity: [{ kind: "tool", title: "Read", status: "error" }] }), "Could not read");
  });

  it("keeps the newest action and running tools through a burst of failures", () => {
    let items = upsertActivityItem([], { text: "Read", toolId: "a", toolStatus: "running" }, "tool");
    for (let i = 0; i < 230; i++) items = upsertActivityItem(items, { text: "Read", toolId: String(i), toolStatus: "error" }, "tool");
    items = upsertActivityItem(items, { text: "Write", toolId: "new", toolStatus: "running" }, "tool");
    expect(items).toHaveLength(200);
    expect(items[0]?.id).toBe("a");
    expect(items.at(-1)?.id).toBe("new");
  });

  it("bounds even distinct check failures and carries scopes through replay until their own retry passes", () => {
    let items: AgentActivityItem[] = [];
    const add = (scope: string, status: string) => {
      items = upsertActivityItem(items, { text: "Bash", toolDetail: `npm test -- ${scope}`, toolStatus: status }, "tool", 2);
      expect(items.length).toBeLessThanOrEqual(2);
    };
    for (const scope of ["api", "web", "core"]) add(scope, "error");
    items = JSON.parse(JSON.stringify(items));
    expect(summarizeActivity(items).failed).toHaveLength(3);
    add("api", "running");
    expect(summarizeActivity(items).failed).toHaveLength(3);
    add("api", "done");
    for (let i = 0; i < 5; i++) add("other", "done");
    expect(summarizeActivity(items).failed.map(item => item.detail)).toEqual(["npm test -- web", "npm test -- core"]);
  });

  it("keeps an unresolved check through rolloff, retry and a different scope", () => {
    const check = { text: "Bash", toolDetail: "npm test -- api", toolStatus: "error" };
    let items = upsertActivityItem([], check, "tool");
    for (let i = 0; i < 230; i++) items = upsertActivityItem(items, { text: "Read", toolStatus: "done" }, "tool");
    expect(items[0]?.historyTruncated).toBe(true);
    items = upsertActivityItem(items, { ...check, toolStatus: "done", toolDetail: "npm test -- web" }, "tool");
    items = upsertActivityItem(items, { ...check, toolStatus: "running" }, "tool");
    expect(summarizeActivity(items).failed).toHaveLength(1);
    items = upsertActivityItem(items, { ...check, toolStatus: "done" }, "tool");
    expect(summarizeActivity(items).failed).toHaveLength(0);
    for (const detail of ["git branch new-name", "git status --unknown", "ls && npm test", "rg pattern > log"]) {
      expect(classifyStep({ kind: "tool", title: "Bash", detail })).toBe("command");
    }
  });

  it("puts Worked for, the clock, files and checks in the run footer", () => {
    const html = renderTurn("normal", fortyToolMetadata());
    expect(/Worked for 4m 12s · [^<]+ · 2 files/.test(html)).toBe(true);
    has(html, '<span class="text-diff-add-fg">+52</span>');
    has(html, "tests ✓");
    has(html, "Review changes");
    // Normal folds the session summary card into the footer.
    hasNot(html, "Session summary");
  });

  it("formats footer leads for stopped and failed runs", () => {
    expect(runFooterParts({ kind: "stopped", workedMs: 63_000, clock: "11:42", files: [] }).lead).toBe("Stopped after 1m 3s");
    expect(runFooterParts({ kind: "failed", workedMs: 500, clock: "11:42", files: [] }).lead).toBe("Failed");
    expect(runFooterParts({ kind: "finished", workedMs: null, clock: "11:42", files: [] }).lead).toBe("Finished");
    expect(runFooterParts({ kind: "finished", workedMs: 1, clock: "", files: [], checks: [{ label: "tests", status: "failed" }] }).checks).toBe("tests failed");
    expect(formatSpan(3_725_000)).toBe("1h 2m");
  });

  it("remembers density per thread, Normal by default", () => {
    const store = memoryStore();
    expect(readDensity("a", store)).toBe("normal");
    writeDensity("a", "verbose", store);
    writeDensity("b", "summary", store);
    expect(readDensity("a", store)).toBe("verbose");
    expect(readDensity("b", store)).toBe("summary");
    expect(readDensity("c", store)).toBe("normal");
    writeDensity("a", "normal", store);
    expect(readDensity("a", store)).toBe("normal");
    expect(nextDensity("summary")).toBe("normal");
    expect(nextDensity("normal")).toBe("verbose");
    expect(nextDensity("verbose")).toBe("summary");
  });

  it("times a thinking block from its first to its last chunk", () => {
    let list = upsertActivityItem([], { text: "Looking" }, "thinking", 200, 1_000);
    list = upsertActivityItem(list, { text: " at the cache" }, "thinking", 200, 9_500);
    expect(list).toEqual([{ kind: "thinking", title: "Looking at the cache", startedAt: 1_000, durationMs: 8_500 }]);
    expect(thoughtLabel(summarizeActivity(list), false)).toBe("Thought for 9s");
  });
});

describe("live reply", () => {
  it("keeps recoverable attempts in Activity and unresolved checks in the outcome", () => {
    const activity: AgentActivityItem[] = [
      { kind: "tool", title: "Bash", detail: "rg missing", status: "error", outputPreview: "lookup exited 1" },
      { kind: "tool", title: "Read", detail: "src/App.tsx", status: "done" }
    ];
    hasNot(renderTurn("normal", { activity }), 'data-turn-row="failed"');
    has(renderTurn("verbose", { activity }), "rg missing");
    activity.push({ kind: "tool", title: "Bash", detail: "npm test", status: "error" });
    hasNot(renderTurn("normal", { activity }, "All good", true), 'data-turn-row="failed"');
    has(renderTurn("normal", { activity }, "All good"), "npm test failed");
    activity.push({ kind: "tool", title: "Bash", detail: "npm test", status: "done" });
    hasNot(renderTurn("normal", { activity }), 'data-turn-row="failed"');
  });

  it("removes stale cues for choices, cancellation and terminal blockers", () => {
    const activity: AgentActivityItem[] = [{ kind: "tool", title: "Edit", detail: "app.ts", status: "running" }];
    const blocked = renderTurn("normal", { activity, error: "Permission denied" }, "Error: Permission denied", true);
    expect(blocked.match(/data-recovery-card/g)).toHaveLength(1);
    for (const html of [
      blocked,
      renderTurn("normal", { activity, cancelled: true }, "Partial", true),
      renderTurn("normal", { activity }, "Choose\n```hub-questions\n{", true)
    ]) hasNot(html, "data-waiting-line");
  });

  it("holds the last completed step, even when an earlier tool finishes last", () => {
    let msg = { content: "Exact prose.", createdAt: new Date().toISOString() } as ThreadMessage;
    const tool = (text: string, toolId: string, toolStatus: string, toolDetail?: string) => {
      msg = applyStreamEventToMessage(msg, { type: "tool", data: { text, toolId, toolStatus, toolDetail } }).msg;
    };
    tool("Edit", "a", "running", "app.ts");
    tool("Bash", "b", "running", "npm test");
    tool("tool_result", "b", "done");
    const editing = renderTurn("normal", msg.metadata, msg.content, true);
    has(editing, "Exact prose.");
    has(editing, "Editing app.ts");
    tool("tool_result", "a", "done");
    has(renderTurn("normal", msg.metadata, msg.content, true), "Edited app.ts");
    tool("Bash", "c", "done", "npm test");
    has(renderTurn("normal", msg.metadata, msg.content, true), "Ran npm test");
  });
});

describe("plain tool names in Activity (S08)", () => {
  const tool = (title: string, detail?: string): AgentActivityItem => ({ kind: "tool", title, detail });

  it("says what a tool does, whatever the engine calls it", () => {
    expect([
      tool("write_to_file", "src/a.ts"), tool("Edit", "src/a.ts"), tool("apply_patch"),
      tool("view_file", "src/a.ts"), tool("Read", "src/a.ts"),
      tool("grep_search", "streak"), tool("Glob", "**/*.ts"),
      tool("WebFetch", "https://example.com"), tool("TodoWrite"),
      tool("command_status")
    ].map(toolName)).toEqual(["Edit", "Edit", "Edit", "Read", "Read", "Search", "Search", "Web", "Plan", "Wait"]);
  });

  it("names a check, an inspection and a plain command apart", () => {
    expect([tool("run_command", "npm test"), tool("Bash", "npm run typecheck"), tool("Bash", "git status"), tool("run_command", "node build.js")].map(toolName))
      .toEqual(["Tests", "Typecheck", "Inspect", "Run"]);
  });

  it("puts an unknown tool into words and never shows an underscore", () => {
    expect([tool("notify_user"), tool("mcp__github__create_issue"), tool("ExitPlanMode"), tool("Task"), tool("browser_subagent"), tool("  ")].map(toolName))
      .toEqual(["Notify user", "Create issue", "Exit plan mode", "Task", "Browser subagent", "Tool"]);
  });
});
