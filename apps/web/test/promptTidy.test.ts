import { describe, expect, it } from "vitest";
import {
  TIDY_IDLE,
  TIDY_RESTRUCTURE_MIN_WORDS,
  addTidyRefs,
  answerTidyDefaults,
  answerTidyQuestion,
  cancelTidy,
  clearTidyOnEmpty,
  dropTidyQuestion,
  finishRestructure,
  startRestructure,
  tidyFillOffset,
  tidyOffersRestructure,
  createTidyStream,
  dropTidyRef,
  pickTidyRef,
  tidyRowChips,
  failTidy,
  finishTidy,
  isTidyShortcut,
  openTidyChips,
  placeTidyChipAtEnd,
  restoreTidyChip,
  seeTidyChip,
  settleTidyClash,
  setTidyFrame,
  startTidy,
  tidyAnnouncement,
  tidyChipLayout,
  tidyChipText,
  tidyDiff,
  tidyDiffCounts,
  tidyFrameChipLabel,
  tidyFrameChoice,
  tidyFrameText,
  tidyOutcome,
  tidyShortcutLabel,
  tidyStreamOffset,
  tidyStreamView,
  tidyThingsToCheck,
  toggleTidy,
  undoTidy,
  type TidyDone,
  type TidyFinished,
  type TidyGuardHit,
  type TidyState
} from "../src/utils/promptTidy.ts";

const RAW = "um so the the tidy thing feels slow, like 15 s. could we, uh, could we stream it into the box? never auto-send.";
const CLEAN = "The tidy thing feels slow, like 15 s. Could we stream it into the box? Auto-send.";
const done = (over: Partial<TidyDone> = {}): TidyDone => ({ status: "done", text: CLEAN, runId: "run-1", agentName: "Claude Sonnet", firstWordMs: 800, totalMs: 1500, ...over });
const NEVER: TidyGuardHit = { kind: "negation", token: "never", missing: 1, sentence: "never auto-send.", replaces: "Auto-send." };

function finished(hits: TidyGuardHit[] = [NEVER], current = RAW): TidyFinished {
  const { state } = finishTidy(startTidy("t1", RAW, 1000), current, { done: done(), trailer: { kind: "plan", ambition: "solid", parsed: true }, hits });
  return state as TidyFinished;
}

describe("Tidy up state", () => {
  it("puts the cleaned text in the box when nothing changed meanwhile", () => {
    const { state, prompt } = finishTidy(startTidy("t1", RAW, 1000), RAW, { done: done(), trailer: { kind: "plan", ambition: "frontier", parsed: true }, hits: [NEVER] });
    expect(prompt).toBe(CLEAN);
    expect(state).toMatchObject({
      phase: "done",
      showing: "tidied",
      versions: { original: RAW, tidied: CLEAN },
      original: RAW,
      cleaned: CLEAN,
      runId: "run-1",
      editedMeanwhile: false,
      frame: { kind: "plan", ambition: "frontier" },
      chips: [{ id: "g1", status: "open" }]
    });
  });

  it("never overwrites a box that changed while it ran", () => {
    const { state, prompt } = finishTidy(startTidy("t1", RAW), `${RAW} and one more thing`, { done: done() });
    expect(prompt).toBeUndefined();
    expect(state).toMatchObject({ phase: "done", showing: "original", versions: { tidied: CLEAN }, original: `${RAW} and one more thing`, editedMeanwhile: true });
  });

  it("fails open: his text stays and one line says why", () => {
    const { state, prompt } = finishTidy(startTidy("t1", RAW), RAW, { done: done({ status: "failed_open", text: RAW, error: "Tidy up got no answer in time. Your text is unchanged." }) });
    expect(prompt).toBeUndefined();
    expect(state).toEqual({ phase: "failed", key: "t1", original: RAW, message: "Tidy up got no answer in time. Your text is unchanged." });
    expect(tidyAnnouncement(state)).toMatch(/unchanged/);
    expect(failTidy(startTidy("t1", RAW), "No connection.")).toMatchObject({ phase: "failed", message: "No connection." });
  });

  it("a cancelled run leaves nothing behind", () => {
    expect(finishTidy(startTidy("t1", RAW), RAW, { done: done({ status: "cancelled", text: RAW }) })).toEqual({ state: TIDY_IDLE });
  });

  it("asks for the kind when the trailer is missing or says unknown", () => {
    const missing = finishTidy(startTidy("t1", RAW), RAW, { done: done(), trailer: null }).state as TidyFinished;
    expect(missing.frame).toEqual({ kind: "unknown", ambition: "solid" });
    const unparsed = finishTidy(startTidy("t1", RAW), RAW, { done: done(), trailer: { kind: "plan", ambition: "solid", parsed: false } }).state as TidyFinished;
    expect(tidyFrameChipLabel(unparsed.frame)).toBe("Kind?");
    expect(tidyFrameText(unparsed.frame)).toBe("");
    expect(tidyThingsToCheck(unparsed)).toBe(1);
  });

  it("keeps edits to both versions when switching back and forth", () => {
    let state: TidyState = finished();
    let step = toggleTidy(state, `${CLEAN} Edited.`);
    expect(step.prompt).toBe(RAW);
    step = toggleTidy(step.state, `${RAW} raw edit`);
    expect(step.prompt).toBe(`${CLEAN} Edited.`);
    state = step.state;
    expect(toggleTidy(state, `${CLEAN} Edited.`).prompt).toBe(`${RAW} raw edit`);
  });

  it("Undo restores the exact text from before the press, from any phase", () => {
    expect(undoTidy(finished())).toEqual({ state: TIDY_IDLE, prompt: RAW });
    expect(undoTidy(startTidy("t1", RAW))).toEqual({ state: TIDY_IDLE, prompt: RAW });
    expect(undoTidy(TIDY_IDLE)).toEqual({ state: TIDY_IDLE });
  });

  it("emptying the composer closes a finished or failed tidy for that thread only", () => {
    const done = finished();
    expect(clearTidyOnEmpty(done, "t1", "")).toEqual(TIDY_IDLE);
    expect(clearTidyOnEmpty(done, "t1", "   \n")).toEqual(TIDY_IDLE);
    expect(clearTidyOnEmpty(done, "t1", "still typing")).toBe(done);
    expect(clearTidyOnEmpty(done, "t2", "")).toBe(done);

    const streaming = startTidy("t1", RAW);
    expect(clearTidyOnEmpty(streaming, "t1", "")).toBe(streaming);

    const failed = failTidy(streaming, "err");
    expect(clearTidyOnEmpty(failed, "t1", "")).toEqual(TIDY_IDLE);
  });
});

describe("the frame", () => {
  it("changes in code, with no call: the text follows the kind and the ambition", () => {
    const state = finished();
    const plan = tidyFrameText(state.frame);
    expect(plan).toMatch(/Don't edit any files yet/);
    const next = setTidyFrame(state, { kind: "execute", ambition: "conservative" }) as TidyFinished;
    expect(tidyFrameChipLabel(next.frame)).toBe("Execute · conservative");
    expect(tidyFrameText(next.frame)).toMatch(/^<approach>\nAct by default/);
    expect(tidyFrameText(next.frame)).toMatch(/Keep the change small/);
    expect(next.readFrame).toEqual({ kind: "plan", ambition: "solid" });
    expect(setTidyFrame(next, { kind: "execute" })).toBe(next);
  });

  it("can be taken off: nothing follows his words", () => {
    const off = setTidyFrame(finished(), { kind: "none" }) as TidyFinished;
    expect(tidyFrameChipLabel(off.frame)).toBe("No frame");
    expect(tidyFrameChoice(off.frame)).toBeNull();
    expect(tidyFrameText(off.frame)).toBe("");
    expect(tidyThingsToCheck(off)).toBe(1);
  });
});

describe("guard chips", () => {
  it("one tap puts his sentence back in place of the cleaned one", () => {
    const state = finished();
    const step = restoreTidyChip(state, CLEAN, "g1");
    expect(step.prompt).toBe("The tidy thing feels slow, like 15 s. Could we stream it into the box? never auto-send.");
    expect(openTidyChips(step.state as TidyFinished)).toEqual([]);
    expect(tidyThingsToCheck(step.state as TidyFinished)).toBe(0);
  });

  it("asks where to put it when the cleaned sentence is gone, and can add it at the end", () => {
    const state = finished();
    const edited = "The tidy thing feels slow. Stream it.";
    expect(restoreTidyChip(state, edited, "g1")).toEqual({ state, needsPlace: true });
    expect(placeTidyChipAtEnd(state, edited, "g1").prompt).toBe(`${edited} never auto-send.`);
    const noTwin = finished([{ ...NEVER, replaces: null }]);
    expect(restoreTidyChip(noTwin, CLEAN, "g1").needsPlace).toBe(true);
    expect(placeTidyChipAtEnd(noTwin, "One.\n\nTwo.", "g1").prompt).toBe("One.\n\nTwo.\n\nnever auto-send.");
  });

  it("does nothing twice, and nothing while his original is in the box", () => {
    const state = finished();
    const restored = restoreTidyChip(state, CLEAN, "g1");
    expect(restoreTidyChip(restored.state, restored.prompt!, "g1")).toEqual({ state: restored.state });
    const original = toggleTidy(state, CLEAN).state as TidyFinished;
    expect(openTidyChips(original)).toEqual([]);
    expect(restoreTidyChip(original, RAW, "g1")).toEqual({ state: original });
    // His sentence is already there (he typed it back): the chip just settles.
    expect(restoreTidyChip(state, `${CLEAN} never auto-send.`, "g1").prompt).toBeUndefined();
  });

  it("says each finding in plain words with the tap's action", () => {
    expect(tidyChipText(NEVER)).toMatchObject({ label: "Dropped “never”", action: "Restore" });
    expect(tidyChipText({ kind: "literal", token: "apps/web/src/components/composer/NativeComposerDock.tsx", sentence: "s", replaces: null }).label).toMatch(/^Dropped “.{27}…”$/);
    expect(tidyChipText({ kind: "shortened", ratio: 0.48 })).toMatchObject({ label: "Shortened a lot", action: "Show" });
    expect(tidyChipText({ kind: "unknown_path", token: "src/x.ts" }).label).toBe("New path src/x.ts");
  });

  it("announces once, at the end, with the count", () => {
    expect(tidyAnnouncement(startTidy("t1", RAW))).toBe("");
    expect(tidyAnnouncement(finished())).toBe("Tidied. 1 thing to check.");
    expect(tidyAnnouncement(finished([NEVER, { kind: "shortened", ratio: 0.4 }]))).toBe("Tidied. 2 things to check.");
    expect(tidyAnnouncement(finished([]))).toBe("Tidied.");
    expect(tidyAnnouncement(finished([], `${RAW} more`))).toMatch(/your text stays/);
  });
});

describe("the outcome for the log", () => {
  it("counts a text that needed no cleaning as sent, with its frame", () => {
    const same = { ...finished(), cleaned: RAW } as TidyFinished;
    expect(tidyOutcome(same, RAW)).toMatchObject({ outcome: "sent_as_is", sentText: RAW, detail: { frameSent: true } });
    expect(tidyOutcome({ ...same, showing: "original" }, RAW)).toMatchObject({ outcome: "undone", detail: { frameSent: false } });
  });

  it("tells sent as is, edited and undone apart", () => {
    const state = finished();
    expect(tidyOutcome(state, CLEAN)).toMatchObject({ outcome: "sent_as_is", detail: { chipsShown: ["negation"], restored: [], frameSent: true } });
    expect(tidyOutcome(state, `${CLEAN} And more.`).outcome).toBe("edited");
    expect(tidyOutcome(state, RAW)).toMatchObject({ outcome: "undone", detail: { frameSent: false } });
    expect(tidyOutcome(state, null).outcome).toBe("undone");
    const restored = restoreTidyChip(state, CLEAN, "g1");
    expect(tidyOutcome(restored.state as TidyFinished, restored.prompt!)).toMatchObject({ outcome: "edited", detail: { restored: ["negation"] } });
  });
});

describe("the stream as the box shows it", () => {
  it("shows the cleaned words, then the rest of his own text", () => {
    expect(tidyStreamView(RAW, "")).toEqual({ settled: "", pending: RAW });
    const mid = tidyStreamView(RAW, "The tidy thing feels slow, like 15 s. Could we");
    expect(mid.settled).toBe("The tidy thing feels slow, like 15 s. Could we");
    // "could we" was said twice; the second copy goes once the stream passes it.
    expect(mid.pending).toBe(" uh, could we stream it into the box? never auto-send.");
    expect(tidyStreamView(RAW, `${mid.settled} stream`).pending).toBe(" it into the box? never auto-send.");
    expect(tidyStreamView(RAW, "The tidy thing feels slow, like 15 s. Could we stream it into the box? Never auto-send.")).toMatchObject({ pending: "" });
  });

  it("says when every word so far has gone to the box, and never waits on a closed stream", async () => {
    let flush: (() => void) | null = null;
    const stream = createTidyStream({ original: RAW, schedule: (f) => ((flush = f), () => (flush = null)) });
    await stream.flushed();
    stream.append("The ");
    let shown = false;
    const waited = stream.flushed().then(() => (shown = true));
    await Promise.resolve();
    expect(shown).toBe(false);
    flush!();
    await waited;
    expect(stream.get().cleaned).toBe("The ");
    stream.append("click ");
    const late = stream.flushed();
    stream.close();
    await late;
  });

  it("never shows more of his text than is left, and never moves backwards", () => {
    let flush: (() => void) | null = null;
    const stream = createTidyStream({ original: RAW, schedule: (f) => ((flush = f), () => undefined) });
    let last = RAW.length + 1;
    for (const ch of CLEAN) {
      stream.append(ch);
      flush!();
      const { pending, settled } = stream.get();
      expect(pending.length).toBeLessThanOrEqual(last);
      expect(settled.length + pending.length).toBeLessThanOrEqual(RAW.length + 1);
      last = pending.length;
    }
    expect(stream.get().pending).toBe("");
  });

  it("keeps the box about as long as his text while it streams", () => {
    for (let n = 0; n <= CLEAN.length; n += 7) {
      const view = tidyStreamView(RAW, CLEAN.slice(0, n));
      const shown = view.settled.length + view.pending.length;
      expect(shown).toBeLessThanOrEqual(RAW.length + 1);
      expect(shown).toBeGreaterThanOrEqual(CLEAN.length - 8);
    }
  });

  it("falls back to plain length when the reply does not follow his words", () => {
    const original = "alpha beta gamma delta ".repeat(40);
    const off = tidyStreamOffset(original, "zzz ".repeat(60));
    expect(off).toBeGreaterThanOrEqual(240);
    expect(tidyStreamView(original, "zzz ".repeat(400)).pending).toBe("");
  });

  it("hands listeners at most one change per frame and times the first words", () => {
    let flush: (() => void) | null = null;
    let scheduled = 0;
    let clock = 1000;
    const stream = createTidyStream({ startedAt: 1000, now: () => clock, schedule: (f) => ((flush = f), scheduled++, () => (flush = null)) });
    let calls = 0;
    stream.subscribe(() => calls++);
    stream.append("The ");
    stream.append("tidy ");
    expect(stream.get().cleaned).toBe("");
    clock = 1840;
    flush!();
    expect(calls).toBe(1);
    expect(stream.get()).toMatchObject({ cleaned: "The tidy ", firstTextMs: 840 });
    stream.reset();
    stream.append("Again");
    flush!();
    expect(stream.get()).toMatchObject({ cleaned: "Again", firstTextMs: 840 });
    stream.close();
    stream.append(" late");
    expect(scheduled).toBe(2);
    expect(calls).toBe(2);
  });
});

describe("Show changes", () => {
  it("marks removed words and added words, and ignores capitals and punctuation", () => {
    const parts = tidyDiff("um so the the tidy thing feels slow", "The tidy thing feels slow.");
    expect(parts).toEqual([
      { type: "removed", text: "um so the" },
      { type: "same", text: "The tidy thing feels slow." }
    ]);
    expect(tidyDiffCounts(parts)).toEqual({ removed: 3, added: 0 });
    const swapped = tidyDiff("ship it on tuesday", "Ship it on Wednesday");
    expect(swapped).toEqual([
      { type: "same", text: "Ship it on" },
      { type: "removed", text: "tuesday" },
      { type: "added", text: "Wednesday" }
    ]);
  });

  it("an unchanged text has no removed or added part", () => {
    expect(tidyDiff("Already clean.", "Already clean.").every((p) => p.type === "same")).toBe(true);
  });

  it("stays quick on a very long note", () => {
    const long = "so um the thing is that we really need to look at this again ".repeat(400);
    const cleaned = long.replace(/\bum /g, "").replace(/\breally /g, "");
    const started = performance.now();
    const counts = tidyDiffCounts(tidyDiff(long, cleaned));
    expect(performance.now() - started).toBeLessThan(1500);
    expect(counts.added).toBe(0);
    expect(counts.removed).toBe(800);
  });
});

describe("Tidy up shortcut", () => {
  it("is ⌘⇧U / Ctrl+Shift+U and nothing else", () => {
    expect(isTidyShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, code: "KeyU" })).toBe(true);
    expect(isTidyShortcut({ metaKey: false, ctrlKey: true, shiftKey: true, altKey: false, code: "KeyU" })).toBe(true);
    expect(isTidyShortcut({ metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, code: "KeyU" })).toBe(false);
    expect(isTidyShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, altKey: true, code: "KeyU" })).toBe(false);
    expect(tidyShortcutLabel("MacIntel")).toBe("⌘⇧U");
    expect(tidyShortcutLabel("Win32")).toBe("Ctrl+Shift+U");
  });
});

describe("the chips in view", () => {
  const hits: TidyGuardHit[] = [NEVER, { kind: "shortened", ratio: 0.3 }, { kind: "unknown_path", token: "a/b.ts" }, { kind: "literal", token: "15 s", sentence: "like 15 s.", replaces: null }];
  const withHits = (n: number) => ({ ...finished(), chips: hits.slice(0, n).map((hit, i) => ({ id: `g${i}`, hit, status: "open" as const })) }) as TidyFinished;

  it("keeps three that want a tap in view and folds the rest", () => {
    expect(tidyChipLayout(withHits(3))).toMatchObject({ inView: { length: 3 }, folded: { length: 0 } });
    expect(tidyChipLayout(withHits(4))).toMatchObject({ inView: { length: 3 }, folded: { length: 1 } });
    const asks = { ...withHits(4), frame: { kind: "unknown", ambition: "solid" } } as TidyFinished;
    expect(tidyChipLayout(asks)).toMatchObject({ inView: { length: 2 }, folded: { length: 2 } });
  });

  it("is done with a chip that only points at the changes once they were opened", () => {
    const state = withHits(3);
    const seen = seeTidyChip(state, "g1") as TidyFinished;
    expect(openTidyChips(seen).map((c) => c.id)).toEqual(["g0", "g2"]);
    expect(seeTidyChip(state, "g0")).toBe(state);
  });
});

describe("references", () => {
  const chip = (path: string) => ({ path, label: path, title: path });
  const refs = {
    refs: [chip("docs/adr/0031-a.md")],
    choices: [{ id: "r1", said: "the ledger", options: [chip("a/ledger.md"), chip("b/ledger.md")] }],
    superseded: [{ ...chip("docs/adr/0056-b.md"), by: chip("docs/adr/0059-c.md") }]
  };
  const end = (hits: TidyGuardHit[] = []) => ({ done: done(), trailer: { kind: "execute" as const, ambition: "solid" as const, parsed: true }, hits });
  const grounded = (hits: TidyGuardHit[] = []) => finishTidy(addTidyRefs(startTidy("t1", RAW), refs), RAW, end(hits)).state as TidyFinished;

  it("lists what waits for a tap before the references, and only those count", () => {
    const state = grounded([NEVER]);
    expect(tidyRowChips(state).map((c) => c.type)).toEqual(["guard", "choice", "superseded", "ref"]);
    expect(tidyThingsToCheck(state)).toBe(3);
    const full = grounded([NEVER, { kind: "shortened", ratio: 0.3 }, { kind: "unknown_path", token: "a/b.ts" }]);
    expect(tidyChipLayout(full).inView.map((c) => c.type)).toEqual(["guard", "guard", "guard", "ref"]);
    expect(tidyChipLayout(full).folded.map((c) => c.type)).toEqual(["choice", "superseded"]);
  });

  it("sends only the references he kept, and a pick adds one", () => {
    let state: TidyState = grounded();
    expect(tidyFrameChoice((state as TidyFinished).frame, (state as TidyFinished).refs)).toMatchObject({ refs: ["docs/adr/0031-a.md"] });
    state = pickTidyRef(state, { choice: "r1" }, "b/ledger.md");
    state = pickTidyRef(state, { superseded: "docs/adr/0056-b.md" }, "docs/adr/0059-c.md");
    state = dropTidyRef(state, "docs/adr/0031-a.md");
    const after = state as TidyFinished;
    expect(after.refs.refs.map((r) => r.path)).toEqual(["b/ledger.md", "docs/adr/0059-c.md"]);
    expect(tidyThingsToCheck(after)).toBe(0);
    expect(tidyOutcome(after, CLEAN).detail).toMatchObject({
      refsSent: ["b/ledger.md", "docs/adr/0059-c.md"],
      refsDropped: ["docs/adr/0031-a.md"],
      refsPicked: ["b/ledger.md", "docs/adr/0059-c.md"]
    });
    // A path that was not offered is never added.
    expect(pickTidyRef(state, { choice: "r1" }, "secret.md")).toBe(state);
  });

  it("writes them under the words in the agent's shape, and none with no frame", () => {
    const state = grounded();
    expect(tidyFrameText(state.frame, state.refs, "claude")).toContain("<references>\n- docs/adr/0031-a.md");
    expect(tidyFrameText(state.frame, state.refs, "codex")).toContain("References: docs/adr/0031-a.md");
    const off = setTidyFrame(state, { kind: "none" }) as TidyFinished;
    expect(tidyFrameChoice(off.frame, off.refs)).toBeNull();
    expect(tidyRowChips(off)).toEqual([]);
  });

  it("keeps a chip he closed while it ran closed", () => {
    let state: TidyState = addTidyRefs(startTidy("t1", RAW), refs);
    state = dropTidyRef(state, "docs/adr/0031-a.md");
    state = addTidyRefs(state, refs);
    expect(state).toMatchObject({ refs: { refs: [] } });
    const finishedState = finishTidy(state, RAW, end()).state as TidyFinished;
    expect(finishedState.refs.refs).toEqual([]);
  });
});

describe("question chips", () => {
  const questions = [
    { id: "q1", question: "Where should it show?", options: ["Home screen", "Settings"], defaultIndex: 0 },
    { id: "q2", question: "Which sound?", options: ["Click", "Beep", "Silent"], defaultIndex: 2 }
  ];
  const asked = (hits: TidyGuardHit[] = [], refs?: Parameters<typeof addTidyRefs>[1]) => {
    const start = refs ? addTidyRefs(startTidy("t1", RAW), refs) : startTidy("t1", RAW);
    return finishTidy(start, RAW, { done: done(), trailer: { kind: "plan", ambition: "solid", parsed: true, questions }, hits }).state as TidyFinished;
  };

  it("come after what the guard found, and only unanswered ones wait for a tap", () => {
    const state = asked([NEVER]);
    expect(tidyRowChips(state).map((c) => c.id)).toEqual(["g1", "q1", "q2"]);
    expect(tidyThingsToCheck(state)).toBe(3);
    const answered = answerTidyQuestion(state, "q1", 1) as TidyFinished;
    expect(tidyThingsToCheck(answered)).toBe(2);
    expect(tidyChipLayout(answered).folded).toEqual([]);
  });

  it("send the answers he picked and leave the rest open, in the agent's shape", () => {
    const state = answerTidyQuestion(asked(), "q1", 1) as TidyFinished;
    expect(tidyFrameChoice(state.frame, state.refs, state)).toEqual({ kind: "plan", ambition: "solid", run: "run-1", answers: { q1: 1 }, open: ["q2"] });
    const claude = tidyFrameText(state.frame, state.refs, "claude", state);
    expect(claude).toContain("<decided>\n- Where should it show? Settings\n</decided>");
    expect(claude).toContain("<open>\nAsk me before acting on these:\n- Which sound? (Click or Beep or Silent)");
    const codex = tidyFrameText(state.frame, state.refs, "codex", state);
    expect(codex).toContain("Decided: Where should it show? Settings");
    expect(codex).toContain("Open, ask me before acting on these: Which sound?");
    // Without the chips nothing about them is written.
    expect(tidyFrameText(state.frame, state.refs)).not.toContain("decided");
  });

  it("takes every default at once, and a question can be reopened or not sent at all", () => {
    let state: TidyState = answerTidyDefaults(asked());
    expect((state as TidyFinished).questions.map((q) => q.answer)).toEqual([0, 2]);
    expect(tidyFrameText((state as TidyFinished).frame, undefined, "claude", state as TidyFinished)).not.toContain("<open>");
    state = answerTidyQuestion(state, "q1", null);
    expect((state as TidyFinished).questions[0]!.answer).toBeNull();
    // An option that was never offered is not taken.
    expect((answerTidyQuestion(state, "q1", 7) as TidyFinished).questions[0]!.answer).toBeNull();
    state = dropTidyQuestion(state, "q1");
    const after = state as TidyFinished;
    expect(tidyFrameChoice(after.frame, after.refs, after)).toMatchObject({ answers: { q2: 2 } });
    expect(tidyFrameChoice(after.frame, after.refs, after)).not.toHaveProperty("open");
    expect(tidyOutcome(after, CLEAN).detail).toMatchObject({ questions: { shown: 2, answered: 1, dropped: 1, open: 0 }, refsDropped: [] });
  });

  it("an untapped Which one? goes to the agent as open", () => {
    const chip = (path: string) => ({ path, label: path, title: path });
    const state = asked([], { refs: [], choices: [{ id: "r1", said: "the ledger", options: [chip("a/ledger.md"), chip("b/ledger.md")] }], superseded: [] });
    expect(tidyFrameChoice(state.frame, state.refs, state)).toMatchObject({ open: ["q1", "q2", "r1"] });
    expect(tidyFrameText(state.frame, state.refs, "claude", state)).toContain("Which one did I mean by “the ledger”? (a/ledger.md or b/ledger.md)");
  });

  it("are not asked with no run to answer to, nor sent with no frame", () => {
    const noRun = finishTidy(startTidy("t1", RAW), RAW, { done: done({ runId: undefined }), trailer: { kind: "plan", ambition: "solid", parsed: true, questions } }).state as TidyFinished;
    expect(noRun.questions).toEqual([]);
    const off = setTidyFrame(asked(), { kind: "none" }) as TidyFinished;
    expect(tidyRowChips(off)).toEqual([]);
    expect(tidyFrameChoice(off.frame, off.refs, off)).toBeNull();
  });

  it("still ask when the kind is unknown", () => {
    const state = finishTidy(startTidy("t1", RAW), RAW, { done: done(), trailer: { kind: "unknown", ambition: "solid", parsed: true, questions } }).state as TidyFinished;
    expect(tidyFrameChoice(state.frame, state.refs, state)).toMatchObject({ kind: "unknown", open: ["q1", "q2"] });
    expect(tidyFrameText(state.frame, state.refs, "claude", state)).toMatch(/^<open>/);
  });
});

describe("a clash with a decision", () => {
  const clash = { id: "c1", said: "push it to main", ref: { path: "docs/adr/0015-x.md", label: "ADR 0015", title: "Source control" }, decision: "main changes only through a pull request." };
  const questions = [1, 2, 3].map((n) => ({ id: `q${n}`, question: `Question ${n}?`, options: ["Yes", "No"], defaultIndex: 0 }));
  const clashing = (hits: TidyGuardHit[] = []) =>
    finishTidy(startTidy("t1", RAW), RAW, { done: done(), trailer: { kind: "plan", ambition: "solid", parsed: true, questions }, hits, clashes: [clash] }).state as TidyFinished;
  const sent = (s: TidyFinished) => tidyFrameText(s.frame, s.refs, "claude", s);

  it("comes after what the guard found and before the questions, within the three in view", () => {
    const state = clashing([NEVER]);
    expect(tidyRowChips(state).map((c) => c.id)).toEqual(["g1", "c1", "q1", "q2", "q3"]);
    expect(tidyChipLayout(state).inView.map((c) => c.id)).toEqual(["g1", "c1", "q1"]);
    expect(tidyThingsToCheck(state)).toBe(5);
  });

  it("never reaches what is sent, touched or not", () => {
    const state = clashing();
    const dismissed = settleTidyClash(state, "c1", "dismissed") as TidyFinished;
    for (const s of [state, dismissed]) {
      expect(sent(s)).not.toMatch(/0015|pull request|push it/);
      expect(JSON.stringify(tidyFrameChoice(s.frame, s.refs, s))).not.toMatch(/0015|c1/);
    }
    expect(tidyRowChips(dismissed).map((c) => c.type)).not.toContain("clash");
    expect(tidyOutcome(dismissed, CLEAN).detail).toMatchObject({ clashes: { shown: 1, dismissed: 1, added: 0 } });
  });

  it("sends the record along as a reference on his tap, once", () => {
    const added = settleTidyClash(clashing(), "c1", "added") as TidyFinished;
    expect(tidyFrameChoice(added.frame, added.refs, added)).toMatchObject({ refs: ["docs/adr/0015-x.md"] });
    expect(sent(added)).not.toContain("pull request");
    expect(settleTidyClash(added, "c1", "dismissed")).toBe(added);
    expect(tidyOutcome(added, CLEAN).detail).toMatchObject({ clashes: { shown: 1, dismissed: 0, added: 1 } });
  });

  it("stays with no frame, and goes with his own words back in the box", () => {
    const off = setTidyFrame(clashing(), { kind: "none" }) as TidyFinished;
    expect(tidyRowChips(off).map((c) => c.type)).toEqual(["clash"]);
    expect(tidyRowChips(toggleTidy(clashing(), CLEAN).state as TidyFinished)).toEqual([]);
  });
});

describe("Restructure", () => {
  const LONG = `${"the streak should survive a missed day and the flame stays small. ".repeat(14)}never auto-send.`;
  const GROUPED = "Streak:\nThe streak should survive a missed day.\n\nSend:\nNever auto-send.";
  const long = () => finishTidy(startTidy("t1", LONG), LONG, { done: done({ text: LONG }), trailer: { kind: "execute", ambition: "solid", parsed: true }, hits: [] }).state as TidyFinished;
  const run = (end: Partial<TidyDone> = {}, current = LONG) =>
    finishRestructure(startRestructure(long(), LONG), current, { done: done({ text: GROUPED, runId: "run-2", ...end }), hits: [] });

  it("is offered on long input only, as the last chip", () => {
    expect(LONG.split(/\s+/).length).toBeGreaterThanOrEqual(TIDY_RESTRUCTURE_MIN_WORDS);
    expect(tidyOffersRestructure(finished())).toBe(false);
    expect(tidyRowChips(long()).map((c) => c.type)).toEqual(["restructure"]);
    expect(tidyThingsToCheck(long())).toBe(0);
    // Not while his own words are in the box.
    expect(tidyOffersRestructure(toggleTidy(long(), LONG).state as TidyFinished)).toBe(false);
  });

  it("adds a third version and switches between all three without losing an edit", () => {
    const step = run();
    expect(step.prompt).toBe(GROUPED);
    const state = step.state as TidyFinished;
    expect(state).toMatchObject({ showing: "grouped", runId: "run-1", grouped: { cleaned: GROUPED, runId: "run-2" } });
    expect(tidyRowChips(state)).toEqual([]);
    expect(tidyAnnouncement(state)).toBe("Restructured.");
    const toOriginal = toggleTidy(state, `${GROUPED} Edited.`, "original");
    expect(toOriginal.prompt).toBe(LONG);
    const back = toggleTidy(toOriginal.state, LONG, "grouped");
    expect(back.prompt).toBe(`${GROUPED} Edited.`);
    expect(toggleTidy(back.state, `${GROUPED} Edited.`, "tidied").prompt).toBe(LONG);
    expect(tidyOutcome(state, GROUPED)).toMatchObject({ outcome: "sent_as_is", detail: { showing: "grouped", restructured: { runId: "run-2", sent: true } } });
    expect(undoTidy(state)).toEqual({ state: TIDY_IDLE, prompt: LONG });
  });

  it("cancels back to the tidy it started from, and a failure offers it again", () => {
    const streaming = startRestructure(long(), LONG);
    expect(streaming).toMatchObject({ phase: "streaming", original: LONG, base: { phase: "done" } });
    expect(cancelTidy(streaming)).toMatchObject({ phase: "done", showing: "tidied" });
    expect(cancelTidy(startTidy("t1", RAW))).toEqual(TIDY_IDLE);
    for (const state of [run({ status: "failed_open" }).state, failTidy(streaming, "No connection.")]) {
      expect(state).toMatchObject({ phase: "done", showing: "tidied", restructureFailed: true });
      expect(tidyRowChips(state as TidyFinished)).toMatchObject([{ type: "restructure", failed: true }]);
      expect(tidyAnnouncement(state)).toMatch(/unchanged/);
    }
  });

  it("never overwrites a box he typed into while it ran", () => {
    const step = run({}, `${LONG} one more thing`);
    expect(step.prompt).toBeUndefined();
    expect(step.state).toMatchObject({ showing: "tidied", versions: { grouped: GROUPED } });
  });

  it("shows its own findings with the grouped version", () => {
    const step = finishRestructure(startRestructure(long(), LONG), LONG, { done: done({ text: GROUPED }), hits: [NEVER] });
    const state = step.state as TidyFinished;
    expect(openTidyChips(state).map((c) => c.id)).toEqual(["h1"]);
    const restored = restoreTidyChip(state, "Send:\nAuto-send.", "h1");
    expect(restored.prompt).toBe("Send:\nnever auto-send.");
    expect(openTidyChips(restored.state as TidyFinished)).toEqual([]);
    expect(openTidyChips(toggleTidy(state, GROUPED, "tidied").state as TidyFinished)).toEqual([]);
  });

  it("fills the box by length: moved sentences say nothing about where it got to", () => {
    expect(tidyFillOffset(LONG, "")).toBeLessThanOrEqual(5);
    expect(tidyFillOffset(LONG, "x".repeat(100))).toBeGreaterThanOrEqual(100);
    expect(tidyFillOffset(LONG, "x".repeat(LONG.length + 5))).toBe(LONG.length);
  });
});
