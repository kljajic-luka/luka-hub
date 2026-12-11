import { describe, expect, it } from "vitest";
import { NOTIFY_DONE_AFTER_MS, shouldFireDesktopNotification } from "../src/utils/notifications.ts";

const away = { permission: "granted" as const, enabled: true, lookingAtThread: false };

describe("shouldFireDesktopNotification (ADR 0048 C4)", () => {
  it("needs you and failed fire whenever Luka is not looking at the thread", () => {
    expect(shouldFireDesktopNotification({ ...away, moment: "needs_you" })).toBe(true);
    expect(shouldFireDesktopNotification({ ...away, moment: "error", runMs: 3_000 })).toBe(true);
    expect(shouldFireDesktopNotification({ ...away, lookingAtThread: true, moment: "needs_you" })).toBe(false);
  });

  it("done fires only for a run over 60 s", () => {
    expect(shouldFireDesktopNotification({ ...away, moment: "done", runMs: NOTIFY_DONE_AFTER_MS + 1 })).toBe(true);
    expect(shouldFireDesktopNotification({ ...away, moment: "done", runMs: 59_000 })).toBe(false);
    expect(shouldFireDesktopNotification({ ...away, moment: "done" })).toBe(false);
    expect(shouldFireDesktopNotification({ ...away, lookingAtThread: true, moment: "done", runMs: 120_000 })).toBe(false);
  });

  it("needs permission and the opt-in", () => {
    expect(shouldFireDesktopNotification({ ...away, permission: "default", moment: "error" })).toBe(false);
    expect(shouldFireDesktopNotification({ ...away, enabled: false, moment: "needs_you" })).toBe(false);
  });
});
