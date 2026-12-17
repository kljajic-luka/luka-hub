import { describe, expect, it } from "vitest";
import { postFirstPaint } from "../src/utils/firstPaint.ts";

describe("firstPaint handshake (ADR 0048 A4)", () => {
  it("posts firstPaint to the native bridges after two animation frames", () => {
    const frames: Array<() => void> = [];
    const sent: Array<[string, unknown]> = [];
    const win = {
      requestAnimationFrame: (fn: () => void) => frames.push(fn),
      webkit: { messageHandlers: { lukaMac: { postMessage: (b: unknown) => sent.push(["lukaMac", b]) } } }
    } as unknown as Parameters<typeof postFirstPaint>[0];
    postFirstPaint(win);
    expect(sent).toEqual([]);
    frames.shift()!();
    expect(sent).toEqual([]);
    frames.shift()!();
    expect(sent).toEqual([["lukaMac", { cmd: "firstPaint" }]]);
  });

  it("does nothing in a plain browser", () => {
    let asked = false;
    postFirstPaint({ requestAnimationFrame: () => (asked = true) } as unknown as Parameters<typeof postFirstPaint>[0]);
    expect(asked).toBe(false);
  });
});

describe("iPhone launch and return (ADR 0073 M07)", () => {
  it("acknowledges the requested route only after it has painted", () => {
    const sent: unknown[] = [];
    const frames: Array<() => void> = [];
    const win = {
      requestAnimationFrame: (cb: () => void) => frames.push(cb),
      webkit: { messageHandlers: { lukaApp: { postMessage: (b: unknown) => sent.push(b) } } }
    } as unknown as Parameters<typeof postFirstPaint>[0];
    const cancel = postFirstPaint(win, 8);
    frames.shift()!();
    cancel();
    frames.shift()!();
    expect(sent).toEqual([]);
    postFirstPaint(win, 9);
    frames.shift()!();
    expect(sent).toEqual([]);
    frames.shift()!();
    expect(sent).toEqual([{ cmd: "firstPaint", reveal: 9 }]);
  });
});
