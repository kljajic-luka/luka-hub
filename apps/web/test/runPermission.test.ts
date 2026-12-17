import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { askForRunAlerts } from "../src/utils/runPermission.ts";

const run = { id: "one", threadId: "thread", status: "running" };

function fixture() {
  let live = true;
  let permission: NotificationPermission = "default";
  const postMessage = vi.fn();
  const page = { __lukaRunAlerts: true, webkit: { messageHandlers: { lukaApp: { postMessage } } },
    __lukaConfirmAlerts: undefined as undefined | ((ticket: string) => boolean) };
  const options = { page, ...run, active: () => live, permission: () => permission,
    check: vi.fn(async () => run), ticket: "mock-tap" };
  return { page, postMessage, options, leave: () => { live = false; }, deny: () => { permission = "denied"; } };
}

describe("iPhone run permission (ADR 0075 F46)", () => {
  it("requires the same live run, then permits one native check for that tap", async () => {
    const { options, page, postMessage } = fixture();
    expect(postMessage).not.toHaveBeenCalled();
    expect(await askForRunAlerts(options)).toBe(true);
    expect(options.check).toHaveBeenCalledWith(run.threadId);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ cmd: "askRunAlerts", ticket: "mock-tap" });
    expect(page.__lukaConfirmAlerts?.("old-tap")).toBe(false);
    const check = page.__lukaConfirmAlerts!;
    expect(check("mock-tap")).toBe(true);
    expect(check("mock-tap")).toBe(false);
  });

  it.each([null, { ...run, status: "error" }, { ...run, status: "done" }, { ...run, status: "cancelled" },
    { ...run, id: "other" }, { ...run, threadId: "other" }])("refuses a stale or finished run: %j", async (current) => {
    const { options, postMessage } = fixture();
    expect(await askForRunAlerts({ ...options, check: async () => current })).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("ignores denial, interrupted checks, old bridges and a lost connection", async () => {
    for (const reason of ["denied", "background", "legacy", "offline"]) {
      const { options, postMessage, deny, page, leave } = fixture();
      if (reason === "denied") deny();
      if (reason === "legacy") page.__lukaRunAlerts = false;
      if (reason === "offline") options.check.mockRejectedValueOnce(new Error("offline"));
      const check = askForRunAlerts(options);
      if (reason === "background") leave();
      expect(await check).toBe(false);
      expect(postMessage).not.toHaveBeenCalled();
    }
  });

  it("checks again after the native settings lookup, before any system request", async () => {
    const { options, page, leave } = fixture();
    await askForRunAlerts(options);
    leave();
    expect(page.__lukaConfirmAlerts?.("mock-tap")).toBe(false);
  });
});

describe("the actual iOS bridge", () => {
  const native = (name: string) => readFileSync(new URL("../../ios/LukaHub/" + name + ".swift", import.meta.url), "utf8");
  const source = native("AppBridge");

  it("never asks from delivery, launch reminders or the generic browser API", async () => {
    expect(native("SigningInfo")).not.toContain(".requestAuthorization(");
    expect(source.match(/\.requestAuthorization\(/g)).toHaveLength(1);
    expect(source.slice(source.indexOf("private func askRunAlerts"), source.indexOf("private func notify(")))
      .toContain(".requestAuthorization(");
    const script = source.match(/static let notifyScript = WKUserScript\(\s*source: """([\s\S]*?)"""/)![1];
    const postMessage = vi.fn();
    const page = {
      webkit: { messageHandlers: { lukaApp: { postMessage } } },
      dispatchEvent: vi.fn(), Notification: undefined as unknown as typeof Notification,
      __lukaSetRunPermission: undefined as unknown as (value: string) => void
    };
    vm.runInNewContext(script, { window: page, Event });
    expect(await page.Notification.requestPermission()).toBe("default");
    page.__lukaSetRunPermission("denied");
    expect(await page.Notification.requestPermission()).toBe("denied");
    expect(postMessage).not.toHaveBeenCalled();
    page.__lukaSetRunPermission("granted");
    new page.Notification("Done", { tag: "thread:test" });
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ cmd: "notify", title: "Done", tag: "thread:test", body: "" });
  });
});
