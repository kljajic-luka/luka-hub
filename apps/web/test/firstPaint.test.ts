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
