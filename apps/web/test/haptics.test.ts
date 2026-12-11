import { beforeEach, describe, expect, it } from "vitest";
import HAPTIC_MAP from "../src/craft/haptics.json";
import {
  allowHaptic,
  haptic,
  HAPTIC_KINDS,
  HAPTIC_MIN_GAP_MS,
  hapticFor,
  hasNativeApp,
  prepareHaptic,
  resetHapticLimiter,
  runEndHaptic
} from "../src/utils/haptics.ts";
import { isRecoverableRunError } from "../src/utils/runErrors.ts";

beforeEach(() => resetHapticLimiter());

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

/** ADR 0048 E3 (report 4.8): haptic map v2. */
describe("haptic map v2", () => {
  const recorder = () => {
    const sent: Array<Record<string, unknown>> = [];
    const win = fakeWindow({ postMessage: (m) => { sent.push(m as Record<string, unknown>); return Promise.resolve(); } });
    return { sent, win };
  };

  it("gives every moment its documented kind", () => {
    expect(HAPTIC_MAP).toMatchObject({
      send: "light",
      "long-press": "medium",
      "run-done": "success",
      "run-error": "error",
      "run-warning": "warning",
      "question-option": "selection",
      "question-submit": "light",
      "sheet-detent": "light",
      stop: "rigid",
      destructive: "medium"
    });
    for (const kind of Object.values(HAPTIC_MAP)) expect(HAPTIC_KINDS).toContain(kind);
    // A destructive confirm is never a success.
    expect(HAPTIC_MAP.destructive).not.toBe("success");
  });

  it("plays at most one non-selection haptic per 100 ms", () => {
    const { sent, win } = recorder();
    haptic("light", win, { at: 1000 });
    haptic("success", win, { at: 1000 + HAPTIC_MIN_GAP_MS - 1 });
    haptic("rigid", win, { at: 1000 + HAPTIC_MIN_GAP_MS });
    expect(sent.map((m) => m.kind)).toEqual(["light", "rigid"]);
  });

  it("a dropped haptic does not push the next one back", () => {
    expect(allowHaptic("light", 0)).toBe(true);
    expect(allowHaptic("light", 60)).toBe(false);
    expect(allowHaptic("light", 110)).toBe(true);
  });

  it("selection ticks are never dropped and never block an impact", () => {
    const { sent, win } = recorder();
    haptic("selection", win, { at: 0 });
    haptic("selection", win, { at: 10 });
    haptic("light", win, { at: 20 });
    haptic("selection", win, { at: 30 });
    expect(sent.map((m) => m.kind)).toEqual(["selection", "selection", "light", "selection"]);
  });

  it("send is a light impact at 0.7, prepared at touch-down", () => {
    const { sent, win } = recorder();
    prepareHaptic("send", win);
    hapticFor("send", win);
    expect(sent).toEqual([
      { cmd: "hapticPrepare", kind: "light" },
      { cmd: "haptic", kind: "light", intensity: 0.7 }
    ]);
    expect(() => prepareHaptic("send", fakeWindow())).not.toThrow();
  });

  it("a finished run is a success only in the foreground after more than about 5 s", () => {
    expect(runEndHaptic({ outcome: "done", runMs: 6000, foreground: true })).toBe("run-done");
    expect(runEndHaptic({ outcome: "done", runMs: 5000, foreground: true })).toBeNull();
    expect(runEndHaptic({ outcome: "done", runMs: 60_000, foreground: false })).toBeNull();
  });

  it("a failed run is an error; a recoverable state is a warning; nothing in the background", () => {
    expect(runEndHaptic({ outcome: "failed", runMs: 100, foreground: true })).toBe("run-error");
    expect(runEndHaptic({ outcome: "failed", runMs: 100, foreground: true, recoverable: true })).toBe("run-warning");
    expect(runEndHaptic({ outcome: "failed", runMs: 100, foreground: false })).toBeNull();
    expect(isRecoverableRunError("429 rate limit exceeded")).toBe(true);
    expect(isRecoverableRunError("spawn claude ENOENT")).toBe(false);
  });
});
