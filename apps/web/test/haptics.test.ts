import { describe, expect, it } from "vitest";
import { haptic, hasNativeApp } from "../src/utils/haptics.ts";

function fakeWindow(handler?: { postMessage: (m: unknown) => unknown }): Window {
  return { webkit: { messageHandlers: handler ? { lukaApp: handler } : {} } } as unknown as Window;
}

describe("haptic", () => {
  it("posts a haptic command when the app bridge is present", () => {
    const sent: unknown[] = [];
    const win = fakeWindow({ postMessage: (m) => { sent.push(m); return Promise.resolve(); } });
    expect(hasNativeApp(win)).toBe(true);
    haptic("success", win);
    expect(sent).toEqual([{ cmd: "haptic", kind: "success" }]);
  });

  it("does nothing without the bridge and never throws", () => {
    expect(hasNativeApp(fakeWindow())).toBe(false);
    expect(() => haptic("light", fakeWindow())).not.toThrow();
    expect(() => haptic("light", undefined)).not.toThrow();
    const throwing = fakeWindow({ postMessage: () => { throw new Error("old app"); } });
    expect(() => haptic("warning", throwing)).not.toThrow();
    const rejecting = fakeWindow({ postMessage: () => Promise.reject(new Error("no")) });
    expect(() => haptic("warning", rejecting)).not.toThrow();
  });
});
