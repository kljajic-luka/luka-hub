import { afterEach, describe, expect, it, vi } from "vitest";
import { forModel, samePair, settlePair, validPair } from "../src/utils/wheelSelection.ts";
import { newerSelection, selectionWrites } from "../src/utils/selectionWrites.ts";
import type { AccountModelOption } from "../src/types.ts";

const models: AccountModelOption[] = [
  { id: "a", label: "Full", efforts: ["low", "high", "max"], defaultEffort: "high" },
  { id: "b", label: "Small", efforts: ["medium"] },
  { id: "c", label: "Fixed", efforts: [] }
];
const a = forModel(models[0], "max");
const b = forModel(models[1], "max");

describe("the destination pair", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("fits once against the destination and rejects obsolete Undo choices", () => {
    expect(b).toEqual({ model: "b", effort: "medium" });
    expect(forModel(models[2], "high")).toEqual({ model: "c", effort: null });
    expect(forModel(models[0], null).effort).toBe("high");
    expect(validPair(models, a)).toBe(true);
    expect(validPair([], a)).toBe(false);
    expect(validPair(models, { ...a, effort: "medium" })).toBe(false);
    expect(validPair(models, { ...a, model: "missing" })).toBe(false);
    expect(samePair(a, forModel(models[0], "max"))).toBe(true);
    expect(samePair(a, b)).toBe(false);
  });

  it("waits for both fingers and the last wheel event without scrollend", () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const gate = settlePair(save);
    gate.move();
    gate.hold(1);
    gate.hold(2);
    gate.move();
    gate.release(1);
    vi.advanceTimersByTime(500);
    gate.release(2);
    vi.advanceTimersByTime(190);
    gate.move();
    vi.advanceTimersByTime(190);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("does nothing on mount, dismissal, cancellation and a late pointer release", () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const gate = settlePair(save);
    vi.runAllTimers();
    gate.move();
    gate.cancel();
    gate.hold(1);
    gate.cancel();
    gate.release(1);
    vi.runAllTimers();
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the latest thread revision even if the other source arrives last", () => {
    const stale = { ...a, revision: 4 }, current = { ...b, revision: 5 };
    expect(newerSelection(stale, current)).toBe(current);
    expect(newerSelection(current, stale)).toBe(current);
  });

  it("holds Send for queued pairs without blocking other scopes", async () => {
    const queue = selectionWrites();
    const order: string[] = [];
    const first = queue.save("thread/provider", async () => { order.push("first"); return a; });
    const send = queue.wait("thread/provider").then(() => order.push("send"));
    const second = queue.save("thread/provider", async () => { order.push("second"); return b; });
    await queue.wait("other/provider");
    expect(order).not.toContain("send");
    await Promise.all([first, second, send]);
    expect(order).toEqual(["first", "second", "send"]);
  });

  it("fails the waiting send, then accepts a retry", async () => {
    const queue = selectionWrites();
    const write = queue.save("scope", async () => { throw Error("offline"); });
    await Promise.all([write, queue.wait("scope")].map(task => expect(task).rejects.toThrow("offline")));
    expect(await queue.save("scope", async () => b)).toEqual(b);
  });
});
