import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProofWatch, type ProofShown } from "../src/features/proof/proofWatch.ts";
import { sheetView } from "../src/features/proof/proofText.ts";
import type { ProofState, ProofView } from "../src/shared/types/proof.ts";

/** A stale "Proven" on the finished line is a false one (ADR 0081): each of these once showed it, or got stuck. */
const view = (state: ProofState, mark = "e:1"): ProofView =>
  ({ state, reason: null, check: null, checkChanged: [], suggestions: [], waits: false, mark, writer: null, run: null });
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("which answer the finished line may show", () => {
  let questions: { id: string; answer: (state: ProofState, mark?: string) => Promise<void>; fail: () => Promise<void> }[];
  let shown: ProofShown;
  let visible: boolean;
  let watch: ProofWatch;
  /** The state, and whether it still stands. "Proven" is only drawn while it is sure. */
  const line = () => (shown.trust === "old" ? null : `${shown.view?.state} ${shown.trust}`);
  beforeEach(() => {
    vi.useFakeTimers();
    questions = [];
    visible = true;
    watch = new ProofWatch({
      ask: (id) => new Promise((resolve, reject) => {
        questions.push({ id, answer: (state, mark) => { resolve(view(state, mark)); return settle(); }, fail: () => { reject(new Error("gone")); return settle(); } });
      }),
      onChange: (next) => { shown = next; }, visible: () => visible
    });
    watch.moved("a");
    watch.look();
  });
  afterEach(() => { watch.stop(); vi.useRealTimers(); });

  it("the old Proven is gone from the moment a turn starts until the hub answered after it", async () => {
    await questions[0].answer("proven");
    expect(line()).toBe("proven sure");
    watch.look();
    watch.moved("a"); // the turn starts
    await questions[1].answer("proven");
    expect(line()).toBeNull();
    watch.moved("a"); // and ends
    watch.look();
    expect(line()).toBeNull();
    expect(shown.view?.state).toBe("proven"); // an open sheet stays open, and does not claim it
    expect(sheetView(shown.view!, false).state).toBe("recheck");
    await questions[2].answer("failed");
    expect(line()).toBe("failed sure");
  });

  it("coming back to a thread starts from nothing", async () => {
    await questions[0].answer("proven");
    watch.moved(null);
    watch.moved("a");
    expect(shown.view).toBeNull();
  });

  it("a page that hides lets go of Proven, and asks once when it is back", async () => {
    await questions[0].answer("proven");
    visible = false;
    watch.doubt();
    watch.look();
    expect(line()).toBe("proven unsure");
    expect(questions).toHaveLength(1);
    visible = true;
    watch.wake(); // visibilitychange
    watch.wake(); // focus
    expect(questions).toHaveLength(2);
    await questions[1].answer("recheck");
    watch.wake(); // online
    expect(questions).toHaveLength(2);
    expect(line()).toBe("recheck sure");
  });

  it("a change that comes while an answer is on its way makes that answer old", async () => {
    watch.doubt();
    await questions[0].answer("proven");
    expect(line()).toBeNull();
    watch.look();
    await questions[1].answer("recheck");
    expect(line()).toBe("recheck sure");
  });

  it("hears that a run moved on another device, and takes Proven back at once", async () => {
    await questions[0].answer("proven", "e:4");
    watch.heard("e:4");
    watch.heard("e:3");
    expect(questions).toHaveLength(1);
    watch.heard("e:5");
    expect(line()).toBe("proven unsure");
    await questions[1].answer("failed", "e:5");
    expect(line()).toBe("failed sure");
    // A hub that started again counts from the beginning.
    watch.heard("f:0");
    expect(questions).toHaveLength(3);
    await questions[2].answer("failed", "f:0");
    expect(line()).toBe("failed sure");
  });

  it("an answer from before what the hub already told is not taken", async () => {
    watch.heard("e:7");
    await questions[0].answer("proven", "e:6");
    expect(line()).toBeNull();
    await vi.advanceTimersByTimeAsync(300);
    await questions[1].answer("failed", "e:7");
    expect(line()).toBe("failed sure");
    // Another thread has numbers of its own.
    watch.moved("b");
    watch.look();
    await questions[2].answer("proven", "e:2");
    expect(line()).toBe("proven sure");
  });

  it("the reply to a tap does not replace what was asked after it", async () => {
    await questions[0].answer("recheck");
    let reply = (_: ProofView) => {};
    const tap = watch.act(() => new Promise((resolve) => { reply = resolve; }));
    watch.moved("a");
    watch.look();
    await questions[1].answer("recheck");
    reply(view("proven"));
    await tap;
    expect(line()).toBe("recheck sure");
    expect(questions).toHaveLength(2);
    await watch.act(async () => view("checking"));
    expect(line()).toBe("checking sure");
  });

  it("a tap that fails or gets a question back leaves the page asking", async () => {
    await questions[0].answer("checking");
    await expect(watch.act(async () => { throw new Error("no"); })).rejects.toThrow("no");
    expect(questions).toHaveLength(2);
    await questions[1].answer("checking");
    expect(await watch.act(async () => ({ needs: { kind: "risky", reason: "It deletes files." } }))).toMatchObject({ kind: "risky" });
    expect(questions).toHaveLength(3);
  });

  it("slow answers still arrive while it checks", async () => {
    await questions[0].answer("checking");
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(questions).toHaveLength(2);
    await questions[1].answer("failed");
    expect(line()).toBe("failed sure");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(questions).toHaveLength(2);
  });

  it("a failed question hides the state and is asked again, ever more slowly", async () => {
    await questions[0].answer("checking");
    await vi.advanceTimersByTimeAsync(2_000);
    await questions[1].fail();
    expect(line()).toBeNull();
    expect(shown.view).not.toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    await questions[2].fail();
    await vi.advanceTimersByTimeAsync(3_900);
    expect(questions).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(100);
    await questions[3].answer("proven");
    expect(line()).toBe("proven sure");
  });

  it("another thread's late failure or answer changes nothing here", async () => {
    watch.moved("b");
    watch.look();
    await questions[1].answer("failed");
    await questions[0].fail();
    expect(shown).toMatchObject({ threadId: "b", trust: "sure", view: { state: "failed" } });
  });
});
