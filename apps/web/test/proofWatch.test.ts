import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProofWatch, type ProofShown } from "../src/features/proof/proofWatch.ts";
import { sheetView } from "../src/features/proof/proofText.ts";
import type { ProofState, ProofView } from "../src/shared/types/proof.ts";

/** A stale "Proven" on the finished line is a false one (ADR 0081): each of these once showed it, or got stuck. */
const view = (state: ProofState): ProofView =>
  ({ state, reason: null, check: null, checkChanged: [], suggestions: [], waits: false, writer: null, run: null });
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("which answer the finished line may show", () => {
  let questions: { id: string; answer: (state: ProofState) => Promise<void>; fail: () => Promise<void> }[];
  let shown: ProofShown;
  let visible: boolean;
  let watch: ProofWatch;
  /** What the line says: only a fresh answer is drawn. */
  const line = () => (shown.fresh ? shown.view?.state : null);
  beforeEach(() => {
    vi.useFakeTimers();
    questions = [];
    visible = true;
    watch = new ProofWatch({
      ask: (id) => new Promise((resolve, reject) => {
        questions.push({ id, answer: (state) => { resolve(view(state)); return settle(); }, fail: () => { reject(new Error("gone")); return settle(); } });
      }),
      onChange: (next) => { shown = next; }, visible: () => visible
    });
    watch.moved("a");
    watch.look();
  });
  afterEach(() => { watch.stop(); vi.useRealTimers(); });

  it("the old Proven is gone from the moment a turn starts until the hub answered after it", async () => {
    await questions[0].answer("proven");
    expect(line()).toBe("proven");
    watch.look();
    watch.moved("a"); // the turn starts
    await questions[1].answer("proven");
    expect(line()).toBeNull();
    watch.moved("a"); // and ends
    watch.look();
    expect(line()).toBeNull();
    expect(shown.view?.state).toBe("proven"); // an open sheet stays open, and does not claim it
    expect(sheetView(shown.view!, shown.fresh).state).toBe("recheck");
    await questions[2].answer("failed");
    expect(line()).toBe("failed");
  });

  it("coming back to a thread starts from nothing", async () => {
    await questions[0].answer("proven");
    watch.moved(null);
    watch.moved("a");
    expect(shown.view).toBeNull();
  });

  it("a change that comes while the page is in the background makes the answer on its way old", async () => {
    visible = false;
    watch.moved("a");
    watch.look();
    await questions[0].answer("proven");
    expect(line()).toBeFalsy();
    visible = true;
    watch.look();
    await questions[1].answer("recheck");
    expect(line()).toBe("recheck");
  });

  it("the reply to a tap does not replace what was asked after it", async () => {
    let reply = (_: ProofView) => {};
    const tap = watch.act(() => new Promise((resolve) => { reply = resolve; }));
    watch.moved("a");
    watch.look();
    await questions[1].answer("recheck");
    reply(view("proven"));
    await tap;
    expect(line()).toBe("recheck");
    expect(questions).toHaveLength(3); // it asks once more instead
    await questions[2].answer("recheck");
    await watch.act(async () => view("checking"));
    expect(line()).toBe("checking");
  });

  it("slow answers still arrive while it checks", async () => {
    await questions[0].answer("checking");
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(questions).toHaveLength(2);
    await questions[1].answer("failed");
    expect(line()).toBe("failed");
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
    expect(line()).toBe("proven");
  });

  it("another thread's late failure or answer changes nothing here", async () => {
    watch.moved("b");
    watch.look();
    await questions[1].answer("failed");
    await questions[0].fail();
    expect(shown).toMatchObject({ threadId: "b", fresh: true, view: { state: "failed" } });
  });
});
