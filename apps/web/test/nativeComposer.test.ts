import { describe, expect, it, vi } from "vitest";
import { composerPlaceholder } from "../src/utils/composerPlaceholder.ts";
import {
  buildComposerMenu,
  createTextOrigin,
  hasNativeComposer,
  onNativeComposerMessage,
  postNativeComposerState,
  postNativeComposerText,
  type ComposerMenuInput
} from "../src/utils/nativeComposer.ts";
import type { AccountSnapshot } from "../src/types.ts";

function fakeWindow(opts: { flag?: boolean; bridge?: boolean }) {
  const posted: unknown[] = [];
  const win = {
    __lukaNativeComposer: opts.flag ? 1 : undefined,
    webkit: opts.bridge ? { messageHandlers: { lukaApp: { postMessage: (m: unknown) => posted.push(m) } } } : undefined
  } as unknown as Window;
  return { win, posted };
}

const account = {
  agent: "claude",
  displayName: "Claude Code",
  models: [
    { id: "opus", label: "Opus 5.5", efforts: ["low", "medium", "high"], defaultEffort: "medium" },
    { id: "haiku", label: "Haiku 5.5", efforts: [] }
  ],
  selection: { model: "opus", effort: "high" },
  cliDefault: { model: "opus", label: "Opus 5.5", effort: null }
} as unknown as AccountSnapshot;

const base: ComposerMenuInput = {
  agents: [
    { id: "claude", name: "Claude", available: true },
    { id: "antigravity", name: "Antigravity", available: false }
  ],
  selectedAgent: "claude",
  account,
  mode: "ask",
  alwaysEdit: false,
  editLocked: false,
  running: false,
  canStop: false,
  hasText: true,
  tidyWorking: false,
  hasRecordings: false,
  contextFraction: 0.42
};

describe("native composer bridge (ADR 0048 F4)", () => {
  it("is on only when the app says it has the bar and the bridge exists", () => {
    expect(hasNativeComposer(fakeWindow({ flag: true, bridge: true }).win)).toBe(true);
    // An older iPhone app: the bridge is there but not the bar, so the web composer stays.
    expect(hasNativeComposer(fakeWindow({ flag: false, bridge: true }).win)).toBe(false);
    // A browser, or the Mac app.
    expect(hasNativeComposer(fakeWindow({ flag: true, bridge: false }).win)).toBe(false);
    expect(hasNativeComposer(fakeWindow({}).win)).toBe(false);
  });

  it("posts state and text to the app, and nothing in a browser", () => {
    const app = fakeWindow({ flag: true, bridge: true });
    postNativeComposerText("t1", "hello", true, app.win);
    expect(app.posted).toEqual([{ cmd: "composerText", key: "t1", text: "hello", focus: true }]);
    const browser = fakeWindow({ flag: false, bridge: true });
    postNativeComposerState({ visible: true } as never, browser.win);
    expect(browser.posted).toEqual([]);
  });

  it("registers and removes the page's handler", () => {
    const { win } = fakeWindow({ flag: true, bridge: true });
    const handler = vi.fn();
    const off = onNativeComposerMessage(handler, win);
    (win as unknown as { __lukaComposer: (m: unknown) => void }).__lukaComposer({ type: "stop" });
    expect(handler).toHaveBeenCalledWith({ type: "stop" });
    off();
    expect((win as unknown as { __lukaComposer?: unknown }).__lukaComposer).toBeUndefined();
  });

  it("never echoes the bar's own typing back, and always sends the page's changes", () => {
    const origin = createTextOrigin();
    expect(origin.shouldSend("t1", "")).toBe(true); // first report of the draft
    origin.typed("t1", "h");
    origin.typed("t1", "he");
    expect(origin.shouldSend("t1", "he")).toBe(false); // what the bar typed
    expect(origin.shouldSend("t1", "")).toBe(true); // sent: the page cleared it
    expect(origin.shouldSend("t1", "")).toBe(false);
    origin.typed("t1", "x");
    expect(origin.shouldSend("t2", "x")).toBe(true); // another thread, same text
    expect(origin.shouldSend("t1", "tidied")).toBe(true);
  });
});

describe("the ＋ menu", () => {
  const ids = (input: Partial<ComposerMenuInput> = {}) => buildComposerMenu({ ...base, ...input }).map((i) => i.id);

  it("holds model, thinking, agent and mode, then the small actions", () => {
    expect(ids()).toEqual(["model", "effort", "agent", "mode", "tidy", "copy", "compact", "actions"]);
    const menu = buildComposerMenu(base);
    const model = menu.find((i) => i.id === "model");
    expect(model?.subtitle).toBe("Opus 5.5");
    expect(model?.children?.map((c) => [c.id, c.checked])).toEqual([
      ["model:opus", true],
      ["model:haiku", false]
    ]);
    expect(menu.find((i) => i.id === "effort")?.children?.map((c) => [c.id, c.checked, c.subtitle])).toEqual([
      ["effort:low", false, undefined],
      ["effort:medium", false, "Default"],
      ["effort:high", true, undefined]
    ]);
    expect(menu.find((i) => i.id === "agent")?.children?.[1]).toMatchObject({ id: "agent:antigravity", subtitle: "Unavailable" });
  });

  it("puts stop and send-now first while a run works", () => {
    expect(ids({ running: true, canStop: true }).slice(0, 2)).toEqual(["steer", "stop"]);
    expect(ids({ running: true, canStop: true, hasText: false })[0]).toBe("stop");
    const stop = buildComposerMenu({ ...base, running: true, canStop: false }).find((i) => i.id === "stop");
    expect(stop).toMatchObject({ disabled: true, destructive: true });
  });

  it("leaves out what does not apply", () => {
    expect(ids({ alwaysEdit: true })).not.toContain("mode");
    expect(ids({ account: null })).not.toContain("model");
    expect(ids({ contextFraction: null })).not.toContain("compact");
    expect(ids({ hasRecordings: true })).toContain("recordings");
    // A model with a fixed thinking level has no Thinking row.
    expect(ids({ account: { ...account, selection: { model: "haiku", effort: null } } as AccountSnapshot })).not.toContain("effort");
    const edit = buildComposerMenu({ ...base, editLocked: true }).find((i) => i.id === "mode")?.children?.[1];
    expect(edit).toMatchObject({ id: "mode:edit", disabled: true });
    const tidy = buildComposerMenu({ ...base, hasText: false }).find((i) => i.id === "tidy");
    expect(tidy?.disabled).toBe(true);
  });
});

describe("composer placeholder", () => {
  const p = { autoRun: null, busy: false, persona: false, agentName: "Claude Code", editMode: false, workspaceName: "Rhythm" };

  it("matches the web composer's wording", () => {
    expect(composerPlaceholder(p)).toBe("Ask Claude Code anything…");
    expect(composerPlaceholder({ ...p, editMode: true })).toBe("Describe the change for Rhythm…");
    expect(composerPlaceholder({ ...p, persona: true, agentName: "@pm" })).toBe("Message @pm…");
    expect(composerPlaceholder({ ...p, busy: true })).toBe("Queue a follow-up (⏎), send it now (⌘⏎), or Esc to stop…");
    expect(composerPlaceholder({ ...p, autoRun: { loaded: false } })).toBe("Steer this run…");
    expect(composerPlaceholder({ ...p, autoRun: { loaded: true, canSteer: false, steerPlaceholder: "", status: "merged", slot: 2 } })).toBe(
      "Merged. Revert it from the supervisor."
    );
  });

  it("drops keyboard hints on the phone", () => {
    expect(composerPlaceholder({ ...p, busy: true, touch: true })).toBe("Queue a follow-up…");
  });
});
