import { describe, expect, it } from "vitest";
import type { AccountSnapshot, StreamEvent, ThreadMessage } from "../src/types.ts";
import { showNativeMenuFrom, type NativeWindow } from "../src/commands/nativeMenus.ts";
import { briefSummary, handoffSent, seamLine, sendTargetLabel, sendTargets, usageLeft } from "../src/utils/sendTargets.ts";
import { applyStreamEventToMessage } from "../src/utils/streamReducer.ts";

const NOW = Date.parse("2026-12-12T12:00:00Z");
const later = "2026-12-12T15:00:00Z";

function account(agent: AccountSnapshot["agent"], used5h: number | null, usedWeek: number | null = null): AccountSnapshot {
  const windows = [
    ...(used5h === null ? [] : [{ window: "5h" as const, usedFraction: used5h, resetsAt: later }]),
    ...(usedWeek === null ? [] : [{ window: "week" as const, usedFraction: usedWeek, resetsAt: later }])
  ];
  return {
    agent,
    displayName: agent,
    quota: { source: "live", observedAt: null, groups: windows.length ? [{ name: "main", windows }] : [], activeGroup: windows.length ? "main" : null },
    models: [],
    selection: { model: "m", effort: null },
    cliDefault: null
  };
}

describe("Send and continue on another engine (ADR 0057)", () => {
  const accounts = [account("claude", 0.9), account("codex", 0.58, 0.09), account("antigravity", null)];
  const all = () => true;

  it("lists every available engine but the thread's own, with what is left", () => {
    expect(sendTargets({ current: "claude", accounts, isAvailable: all, now: NOW })).toEqual([
      { agent: "codex", name: "Codex", usage: "42% left" },
      { agent: "antigravity", name: "Antigravity", usage: null }
    ]);
    expect(sendTargets({ current: "codex", accounts, isAvailable: all, now: NOW }).map((t) => t.agent)).toEqual(["claude", "antigravity"]);
  });

  it("leaves out an engine that is not installed and never offers more than two", () => {
    const targets = sendTargets({ current: "claude", accounts, isAvailable: (id) => id !== "codex", now: NOW });
    expect(targets.map((t) => t.agent)).toEqual(["antigravity"]);
    for (const current of ["claude", "codex", "antigravity"]) {
      expect(sendTargets({ current, accounts, isAvailable: all, now: NOW }).length).toBeLessThanOrEqual(2);
    }
  });

  it("offers nothing on a thread that is on no engine of its own, or before usage has loaded", () => {
    expect(sendTargets({ current: "grok", accounts, isAvailable: all })).toEqual([]);
    expect(sendTargets({ current: "persona", accounts, isAvailable: all })).toEqual([]);
    expect(sendTargets({ current: "claude", accounts: null, isAvailable: all }).map((t) => t.usage)).toEqual([null, null]);
  });

  it("names the week only when it is the tighter window, and counts a window that reset as full", () => {
    expect(usageLeft(account("codex", 0.2, 0.95), NOW)).toBe("5% of the week left");
    expect(usageLeft(account("codex", 0.2, 0.5), NOW)).toBe("50% of the week left");
    expect(usageLeft(account("codex", 0.6, 0.1), NOW)).toBe("40% left");
    expect(usageLeft(account("codex", 1), Date.parse(later) + 1)).toBe("100% left");
    expect(usageLeft(account("codex", null, 0.3), NOW)).toBe("70% of the week left");
    expect(usageLeft(undefined)).toBeNull();
  });

  it("writes a native menu row as one line", () => {
    expect(sendTargetLabel({ agent: "codex", name: "Codex", usage: "42% left" })).toBe("Codex · 42% left");
    expect(sendTargetLabel({ agent: "antigravity", name: "Antigravity", usage: null })).toBe("Antigravity");
  });
});

describe("timeline line of an engine switch (ADR 0057)", () => {
  const base = { decisionReason: "agent_switch", intent: "continue" as const, turnSeq: 4 };

  it("shows a switch, and says when the engine picked its session back up", () => {
    expect(seamLine({ ...base, syncMode: "fresh_ledger", fromAgent: "claude", toAgent: "codex" })).toEqual({
      label: "Claude to Codex", turnSeq: 4, fellBack: false
    });
    expect(seamLine({ ...base, syncMode: "resume_delta", fromAgent: "codex", toAgent: "claude" })?.label).toBe("Codex to Claude · resumed");
  });

  it("does not call a fallback to the full brief resumed", () => {
    expect(seamLine({ ...base, syncMode: "resume_delta", fromAgent: "claude", toAgent: "codex", fellBack: true })).toEqual({
      label: "Claude to Codex", turnSeq: 4, fellBack: true
    });
  });

  it("stays away from turns on one engine and from turns saved before the turn number was kept", () => {
    expect(seamLine({ ...base, syncMode: "resume_delta", fromAgent: "claude", toAgent: "claude" })).toBeNull();
    expect(seamLine({ ...base, syncMode: "fresh_ledger", fromAgent: null, toAgent: "claude" })).toBeNull();
    expect(seamLine({ syncMode: "fresh_ledger", decisionReason: "x", intent: "continue" })).toBeNull();
    expect(seamLine(undefined)).toBeNull();
  });

  it("keeps who, the turn and the size from the live seam event, and a later fallback", () => {
    const msg = { id: "a", threadId: "t", role: "assistant", agent: "codex", content: "", metadata: null, createdAt: "" } as ThreadMessage;
    const data = {
      syncMode: "resume_delta", decisionReason: "codex_warm_delta", intent: "continue",
      provenance: { fromAgent: "claude", toAgent: "codex", turnSeq: 7 }, budget: { estimatedTokens: 615, maxTokens: 3000 }
    };
    const first = applyStreamEventToMessage(msg, { type: "handoff.seam.prepared", data } as StreamEvent).msg;
    expect(first.metadata?.handoff).toEqual({
      syncMode: "resume_delta", decisionReason: "codex_warm_delta", intent: "continue",
      fromAgent: "claude", toAgent: "codex", turnSeq: 7, estimatedTokens: 615
    });
    expect(seamLine(first.metadata?.handoff)?.label).toBe("Claude to Codex · resumed");
    const second = applyStreamEventToMessage(first, { type: "handoff.seam.prepared", data: { ...data, fellBack: true } } as StreamEvent).msg;
    expect(seamLine(second.metadata?.handoff)).toEqual({ label: "Claude to Codex", turnSeq: 7, fellBack: true });
  });

  it("sums the brief up in one line", () => {
    const brief = { fromAgent: "claude", toAgent: "codex", syncMode: "fresh_ledger" as const, estimatedTokens: 2390 };
    expect(briefSummary(brief, false)).toBe("Claude to Codex · full brief · about 2,390 tokens");
    expect(briefSummary({ ...brief, syncMode: "resume_delta" }, false)).toBe("Claude to Codex · resumed, only what changed · about 2,390 tokens");
    expect(briefSummary({ ...brief, syncMode: "resume_delta" }, true)).toBe("Claude to Codex · full brief, its session did not reopen · about 2,390 tokens");
  });
});

describe("page menus on the iPhone (ADR 0057)", () => {
  const el = { getBoundingClientRect: () => ({ left: 300, top: 500, bottom: 544, width: 44, height: 44 }) } as unknown as Element;
  function shell(flags: Partial<NativeWindow>) {
    const posted: Array<Record<string, unknown>> = [];
    const handler = { postMessage: (body: unknown) => posted.push(body as Record<string, unknown>) };
    const win = { ...flags, webkit: { messageHandlers: { lukaApp: handler, lukaMac: handler } } } as unknown as NativeWindow;
    return { win, posted };
  }

  it("asks the iPhone shell only for a menu that opted in, with the control's box", () => {
    const { win, posted } = shell({ __lukaPageMenus: true });
    const original = globalThis.window;
    (globalThis as { window?: unknown }).window = win;
    try {
      let ran = "";
      const entries = [{ label: "Send and continue on", disabled: true }, { label: "Codex · 42% left", run: () => { ran = "codex"; } }];
      expect(showNativeMenuFrom(el, entries)).toBe(false);
      expect(showNativeMenuFrom(el, entries, { phone: true })).toBe(true);
      expect(posted).toHaveLength(1);
      expect(posted[0]).toMatchObject({ cmd: "contextMenu", rect: { x: 300, y: 500, w: 44, h: 44 } });
      expect((posted[0].items as Array<{ title: string; enabled: boolean }>).map((i) => [i.title, i.enabled])).toEqual([
        ["Send and continue on", false], ["Codex · 42% left", true]
      ]);
      win.__lukaContextMenu?.(posted[0].id as number, "1");
      expect(ran).toBe("codex");
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
  });

  it("opens nothing natively in a browser", () => {
    const { win, posted } = shell({});
    const original = globalThis.window;
    (globalThis as { window?: unknown }).window = win;
    try {
      expect(showNativeMenuFrom(el, [{ label: "Codex", run: () => undefined }], { phone: true })).toBe(false);
      expect(posted).toHaveLength(0);
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
  });
});

describe("one entry for a sent handoff (ADR 0075 F37)", () => {
  const thread = [
    { id: "u1", role: "user" },
    { id: "a1", role: "assistant", agent: "claude" },
    { id: "u2", role: "user" },
    { id: "a2", role: "assistant", agent: "antigravity" }
  ];

  it("is sent once the picked engine is the one answering", () => {
    expect(handoffSent(thread, "a2", "antigravity")).toBe(true);
  });

  it("is not sent before a run, after it, or for another engine picked meanwhile", () => {
    expect(handoffSent(thread, null, "antigravity")).toBe(false);
    expect(handoffSent(thread, "gone", "antigravity")).toBe(false);
    expect(handoffSent(thread, "a2", "codex")).toBe(false);
    expect(handoffSent(thread, "u2", "antigravity")).toBe(false);
  });
});
