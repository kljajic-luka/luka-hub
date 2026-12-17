import { describe, expect, it, vi } from "vitest";
import { composerPlaceholder } from "../src/utils/composerPlaceholder.ts";
import {
  buildComposerMenu,
  hasCalmComposer,
  phoneWritingMenu,
  runningComposerActions,
  composerSession,
  createTextOrigin,
  hasNativeComposer,
  nativeComposerStreamsTidy,
  nativeComposerSupportsAttachments,
  onNativeComposerMessage,
  postNativeAttachmentPicker,
  postNativeComposerState,
  postNativeComposerText,
  postNativeComposerTidy,
  pumpTidyToNative,
  type ComposerMenuInput
} from "../src/utils/nativeComposer.ts";
import { createTidyStream } from "../src/utils/promptTidy.ts";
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

  it("never sends back an older keystroke when newer typing already reached the page", () => {
    // Found in the simulator (12a): the page runs its text effect after the next keystroke has
    // arrived, so the effect sees "Hom" while the bar already holds "Home". Sending "Hom" took
    // the letter out of the field, and the next key made "Hom draft".
    const origin = createTextOrigin();
    expect(origin.shouldSend("t1", "")).toBe(true);
    origin.typed("t1", "Hom");
    origin.typed("t1", "Home");
    expect(origin.shouldSend("t1", "Hom")).toBe(false); // the old echo
    expect(origin.shouldSend("t1", "Home")).toBe(false); // the newest echo
    origin.typed("t1", "Home ");
    origin.typed("t1", "Home d");
    expect(origin.shouldSend("t1", "Home d")).toBe(false); // one render for both keys
    expect(origin.shouldSend("t1", "Home ")).toBe(true); // nothing is waiting: a page change, sent
    // The page clears the field while a keystroke is still unreported: the clear is sent.
    origin.typed("t1", "a");
    origin.typed("t1", "ab");
    expect(origin.shouldSend("t1", "")).toBe(true);
    expect(origin.shouldSend("t1", "a")).toBe(true); // that keystroke was void once the page wrote
  });

  it("never sends back an old keystroke however far a busy page falls behind (F55)", () => {
    // iPhone audit F55: with a heavy file attached the page rendered "Where d" after the bar had
    // typed twenty more keys. Only the last 16 were remembered, so "Where d" went back to the bar,
    // Send posted it, and Send anyway sent 7 of 27 characters.
    const words = "Where does the tempo drift?";
    const origin = createTextOrigin();
    expect(origin.shouldSend("t1", "")).toBe(true);
    for (let i = 1; i <= words.length; i += 1) origin.typed("t1", words.slice(0, i));
    expect(origin.shouldSend("t1", "Where d")).toBe(false);
    expect(origin.shouldSend("t1", words)).toBe(false);
    // The page's own change after that still goes to the bar.
    expect(origin.shouldSend("t1", "")).toBe(true);
  });

  it("never sends back a long paste the bar already deleted", () => {
    const paste = "x".repeat(5000);
    const origin = createTextOrigin();
    expect(origin.shouldSend("t1", "")).toBe(true);
    origin.typed("t1", paste);
    origin.typed("t1", "");
    for (const text of ["N", "No", "Now", "Now ", "Now t", "Now ty", "Now typ", "Now typi", "Now typin", "Now typing",
      "Now typing a", "Now typing a s", "Now typing a sh", "Now typing a sho", "Now typing a shor", "Now typing a short"]) origin.typed("t1", text);
    expect(origin.shouldSend("t1", paste)).toBe(false);
    expect(origin.shouldSend("t1", "Now typing a short")).toBe(false);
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
  const p = { job: null, busy: false, persona: false, agentName: "Claude Code", editMode: false, workspaceName: "Rhythm" };

  it("matches the web composer's wording", () => {
    expect(composerPlaceholder(p)).toBe("Ask Claude Code anything…");
    expect(composerPlaceholder({ ...p, editMode: true })).toBe("Describe the change for Rhythm…");
    expect(composerPlaceholder({ ...p, persona: true, agentName: "@pm" })).toBe("Message @pm…");
    expect(composerPlaceholder({ ...p, busy: true })).toBe("Queue a follow-up (⏎), send it now (⌘⏎), or Esc to stop…");
    // On a job's page the server's line wins, also while its agent works (ADR 0065).
    expect(composerPlaceholder({ ...p, busy: true, job: "Ask or change something…" })).toBe("Ask or change something…");
  });

  it("keeps the calm bar's hints short enough for one row", () => {
    expect(composerPlaceholder({ ...p, calm: true })).toBe("Ask anything…");
    expect(composerPlaceholder({ ...p, calm: true, editMode: true })).toBe("Describe a change…");
    expect(composerPlaceholder({ ...p, calm: true, busy: true })).toBe("Queue a follow-up…");
    expect(composerPlaceholder({ ...p, calm: true, persona: true, agentName: "@pm" })).toBe("Message @pm…");
  });

  it("drops keyboard hints on the phone", () => {
    expect(composerPlaceholder({ ...p, busy: true, touch: true })).toBe("Queue a follow-up…");
  });
});

describe("Tidy up in the native field (ADR 0061)", () => {
  it("streams only to an app that says it can, so an older one gets the text whole", () => {
    const { win, posted } = fakeWindow({ flag: true, bridge: true });
    expect(nativeComposerStreamsTidy(win)).toBe(false);
    (win as unknown as { __lukaNativeComposer: number }).__lukaNativeComposer = 2;
    expect(nativeComposerStreamsTidy(win)).toBe(true);
    postNativeComposerTidy({ phase: "end", key: "t1", text: null }, win);
    expect(posted).toEqual([{ cmd: "composerTidy", phase: "end", key: "t1", text: null }]);
  });

  it("sends the first words at once and then about 12 batches a second, never a stale one", () => {
    vi.useFakeTimers();
    try {
      const original = "um so the tidy thing feels slow and it should stream";
      const stream = createTidyStream({ original, schedule: (flush) => { const id = setTimeout(flush, 0); return () => clearTimeout(id); } });
      const sent: { text: string; settled: number }[] = [];
      const stop = pumpTidyToNative(stream, (text, settled) => sent.push({ text, settled }));
      expect(sent).toEqual([]);
      stream.append("The ");
      vi.advanceTimersByTime(0);
      expect(sent).toEqual([{ text: "The tidy thing feels slow and it should stream", settled: 4 }]);
      const words = ["tidy ", "thing ", "feels ", "slow ", "and ", "it ", "should ", "stream"];
      for (let i = 0; i < 100; i++) {
        if (i < words.length) stream.append(words[i]);
        vi.advanceTimersByTime(10);
      }
      // The words came over 80 ms: one batch for them, and nothing while nothing changes.
      expect(sent.length).toBeLessThanOrEqual(3);
      expect(sent.at(-1)).toEqual({ text: "The tidy thing feels slow and it should stream", settled: 46 });
      stop();
      stream.append("!");
      vi.advanceTimersByTime(500);
      expect(sent.at(-1)!.settled).toBe(46);

      // Back in the thread: what streamed so far arrives at once.
      const again: string[] = [];
      pumpTidyToNative(stream, (text) => again.push(text))();
      expect(again).toEqual(["The tidy thing feels slow and it should stream!"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("attachment picker bridge (v3)", () => {
  it("adds Photos, Camera, and Files to the native + menu only when attachmentsEnabled is true", () => {
    expect(buildComposerMenu(base).map((i) => i.id)).not.toContain("attach:photos");
    const ids = buildComposerMenu({ ...base, attachmentsEnabled: true }).map((i) => i.id);
    expect(ids.slice(0, 4)).toEqual(["attach:photos", "attach:camera", "attach:files", "model"]);

    const modeOnly = buildComposerMenu({
      ...base,
      account: null,
      agents: [{ id: "claude", name: "Claude", available: true }],
      attachmentsEnabled: true
    });
    expect(modeOnly.map((i) => i.id).slice(0, 4)).toEqual(["attach:photos", "attach:camera", "attach:files", "mode"]);
    expect(modeOnly.find((i) => i.id === "mode")?.section).toBe(true);
  });

  it("gates native picker requests to v3 bridge", () => {
    const v2 = fakeWindow({ flag: true, bridge: true });
    (v2.win as unknown as { __lukaNativeComposer: number }).__lukaNativeComposer = 2;
    expect(nativeComposerSupportsAttachments(v2.win)).toBe(false);
    expect(postNativeAttachmentPicker("photos", "t1", v2.win)).toBe(false);
    expect(v2.posted).toEqual([]);

    const v3 = fakeWindow({ flag: true, bridge: true });
    (v3.win as unknown as { __lukaNativeComposer: number }).__lukaNativeComposer = 3;
    expect(nativeComposerSupportsAttachments(v3.win)).toBe(true);
    expect(postNativeAttachmentPicker("camera", "t1", v3.win)).toBe(true);
    expect(v3.posted).toEqual([{ cmd: "composerAttach", source: "camera", key: "t1" }]);
  });
});


describe("Phone B (session 09)", () => {
  it("negotiates independently from native attachment support and keeps a web fallback", () => {
    const { win } = fakeWindow({ flag: true, bridge: true });
    expect(hasCalmComposer(win)).toBe(false);
    Object.assign(win, { __lukaNativeComposer: 2, __lukaCalmComposer: 1 });
    expect(hasCalmComposer(win)).toBe(true);
    expect(nativeComposerSupportsAttachments(win)).toBe(false);
    Object.assign(win, { webkit: { messageHandlers: { lukaApp: {} } } });
    expect(hasNativeComposer(win)).toBe(false);
    expect(hasCalmComposer(win)).toBe(false);
  });

  it("puts attachments first only when enabled and keeps writing, queue, Stop and New line", () => {
    const ids = (enabled: boolean) => phoneWritingMenu(buildComposerMenu({
      ...base, running: true, canStop: true, attachmentsEnabled: enabled
    })).map(m => m.id);
    expect(ids(true).slice(0, 4)).toEqual(["attach:photos", "attach:camera", "attach:files", "newline"]);
    expect(ids(false)).toEqual(["newline", "tidy", "copy", "steer", "stop", "compact", "actions"]);
    expect(buildComposerMenu(base).map(m => m.id)).toEqual(expect.arrayContaining(["agent", "model", "effort"]));
  });

  it("keeps bare Stop accessible without deleting a pending follow-up on both phone bars", () => {
    expect(runningComposerActions(false, false, true)).toEqual([]);
    expect(runningComposerActions(true, true, false).map(row => row.id)).toEqual(["stop"]);
    const bundle = buildComposerMenu({ ...base, running: true, canStop: false, hasText: false, hasFiles: true });
    expect(phoneWritingMenu(bundle).filter(row => row.id === "stop" || row.id === "steer").map(row => row.id))
      .toEqual(runningComposerActions(true, false, true).map(row => row.id));
    expect(bundle.find(row => row.id === "stop")?.disabled).toBe(true);
  });

  it("ignores a previous visit, replayed sends, stale edits, and updates for an older page revision", () => {
    const session = composerSession("home");
    const ack = { key: "home", session: session.id, revision: 5, pageRevision: 0 };
    expect(session.receive({ ...ack, type: "text", text: "one" })).toBe(true);
    expect(session.receive({ ...ack, type: "text", text: "late", revision: 4 })).toBe(false);
    const submit = { ...ack, type: "submit" as const, request: 1, text: "one" };
    expect(session.receive(submit)).toBe(true);
    expect(session.receive(submit)).toBe(false);
    expect(session.receive({ ...submit, key: "thread", request: 2 })).toBe(false);
    expect(composerSession("home").receive(submit)).toBe(false);
    expect(session.write()).toEqual({ session: session.id, revision: 5, pageRevision: 1 });
    expect(session.receive({ ...submit, request: 2 })).toBe(false);
    expect(session.receive({ ...ack, type: "text", text: "two", revision: 6 })).toBe(true);
    expect(session.receive({ ...submit, pageRevision: 1, request: 3 })).toBe(false);
  });
});
