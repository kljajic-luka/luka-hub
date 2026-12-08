import { describe, expect, it } from "vitest";
import type { HubUpdateState } from "../src/types.ts";
import { changeLabel, hubUpdateView, nativeNote, pollDelay } from "../src/utils/hubUpdate.ts";

function state(overrides: Partial<HubUpdateState> = {}): HubUpdateState {
  return {
    enabled: true,
    boot: "b1",
    running: "aaaaaaa",
    latest: "bbbbbbb",
    behind: 3,
    changes: [],
    checkedAt: "2026-12-08T10:00:00.000Z",
    native: { mac: false, ios: false },
    supervisor: "mac-app",
    blockers: [],
    canApply: true,
    status: "idle",
    ...overrides
  };
}

describe("hub update card (ADR 0028)", () => {
  it("stays hidden when the hub is current or updates are off", () => {
    expect(hubUpdateView(null, null)).toEqual({ kind: "hidden" });
    expect(hubUpdateView(state({ behind: 0 }), "aaaaaaa")).toEqual({ kind: "hidden" });
  });

  it("offers the update, or says why it can't run now", () => {
    expect(hubUpdateView(state(), "aaaaaaa")).toEqual({ kind: "available", title: "3 improvements merged since this version", detail: null, blocked: false });
    expect(hubUpdateView(state({ behind: 1 }), "aaaaaaa")).toMatchObject({ title: "1 improvement merged since this version" });
    const blocked = hubUpdateView(state({ canApply: false, blockers: ["2 auto-runs are working. Update after they finish, or stop them first."] }), "aaaaaaa");
    expect(blocked).toMatchObject({ kind: "available", blocked: true, detail: "2 auto-runs are working. Update after they finish, or stop them first." });
    expect(hubUpdateView(state({ native: { mac: false, ios: true } }), "aaaaaaa")).toMatchObject({ detail: "The iPhone app changed too: reinstall it from Xcode after this." });
  });

  it("shows progress, failure, and asks for a reload when the server runs newer code than the page", () => {
    expect(hubUpdateView(state({ status: "updating", step: "Building" }), "aaaaaaa")).toEqual({ kind: "updating", title: "Building…" });
    expect(hubUpdateView(state({ status: "restarting" }), "aaaaaaa").kind).toBe("restarting");
    expect(hubUpdateView(state({ status: "failed", error: "npm run build failed. Nothing changed." }), "aaaaaaa")).toMatchObject({ kind: "failed", detail: "npm run build failed. Nothing changed." });
    expect(hubUpdateView(state({ running: "ccccccc", behind: 0 }), "aaaaaaa").kind).toBe("reload");
    // While it updates, the commit moves under the page on purpose: no reload prompt yet.
    expect(hubUpdateView(state({ running: "ccccccc", status: "updating" }), "aaaaaaa").kind).toBe("updating");
  });

  it("reads squash subjects as sentences and notes native app changes", () => {
    expect(changeLabel({ subject: "feat(web): show work that finished while you were away" })).toBe("Show work that finished while you were away");
    expect(changeLabel({ subject: "One-handed phone diff wrapping" })).toBe("One-handed phone diff wrapping");
    expect(nativeNote({ native: { mac: true, ios: true } })).toBe("The Mac and iPhone apps changed too: rebuild them after this.");
    expect(nativeNote({ native: { mac: true, ios: false } })).toMatch(/build:mac/);
    expect(pollDelay(state({ status: "updating" }))).toBe(1_200);
    expect(pollDelay(null)).toBe(300_000);
  });
});
