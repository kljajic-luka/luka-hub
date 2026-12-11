import { describe, expect, it } from "vitest";
import { watchSeenFor } from "../src/utils/seenFor.ts";

type Callback = (entries: Array<{ isIntersecting: boolean; intersectionRatio: number }>) => void;

function harness() {
  let cb: Callback = () => undefined;
  let disconnected = false;
  class FakeIO {
    constructor(fn: Callback) {
      cb = fn;
    }
    observe() {}
    disconnect() {
      disconnected = true;
    }
  }
  const timers = new Map<number, () => void>();
  let next = 1;
  const doc = { visibilityState: "visible" as DocumentVisibilityState };
  const env = {
    IntersectionObserver: FakeIO as unknown as typeof IntersectionObserver,
    document: doc,
    setTimeout: (fn: () => void) => {
      timers.set(next, fn);
      return next++;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    }
  };
  const fire = () => {
    for (const [id, fn] of [...timers]) {
      timers.delete(id);
      fn();
    }
  };
  return { env, doc, show: (ratio = 1) => cb([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]), fire, timers, isDisconnected: () => disconnected };
}

describe("watchSeenFor", () => {
  it("fires once after the element stays on screen for the wait", () => {
    const h = harness();
    let seen = 0;
    watchSeenFor({} as Element, 1000, () => (seen += 1), h.env);
    h.show();
    expect(seen).toBe(0);
    h.fire();
    expect(seen).toBe(1);
    expect(h.isDisconnected()).toBe(true);
  });

  it("restarts when the element leaves before the wait, and ignores a sliver", () => {
    const h = harness();
    let seen = 0;
    watchSeenFor({} as Element, 1000, () => (seen += 1), h.env);
    h.show(0.2);
    expect(h.timers.size).toBe(0);
    h.show();
    h.show(0);
    expect(h.timers.size).toBe(0);
    expect(seen).toBe(0);
  });

  it("does not count time while the page is hidden", () => {
    const h = harness();
    let seen = 0;
    watchSeenFor({} as Element, 1000, () => (seen += 1), h.env);
    h.show();
    h.doc.visibilityState = "hidden";
    h.fire();
    expect(seen).toBe(0);
  });
});
