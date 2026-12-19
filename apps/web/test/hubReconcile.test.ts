import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reachAllowsSend, reconcileVerdict, RECONCILE_MAX_HUNG, RECONCILE_READ_MS, type HubReach } from "../src/shared/api/hubReach.ts";
import { checkHub, hubReach, reconcileReads, resetHubReachForTest } from "../src/shared/api/reach.ts";
import { ApiError } from "../src/shared/api/client.ts";

// F64: after a return the app reads the threads and the open thread before Send, a queued
// follow-up or Stop & send may go (App.tsx uses these three for its send, queue and reconcile).
const reach = (kind: HubReach["kind"]): HubReach => ({ kind, cause: kind === "ok" ? null : "silent", since: kind === "ok" ? null : 1, checking: false, attempts: 0 });
const ok = <T,>(value: T) => () => Promise.resolve(value);
const fail = (err: unknown) => () => Promise.reject(err);
const hang = () => new Promise<never>(() => undefined);

describe("the send gate after a return (F64)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { resetHubReachForTest(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("Send and the queue wait while the hub is gone or not yet read again, and only then", () => {
    expect(reachAllowsSend(reach("ok"))).toBe(true);
    expect(reachAllowsSend(reach("lost"))).toBe(false);
    expect(reachAllowsSend(reach("back"))).toBe(false);
  });

  it("any answer from the hub reconciles: a thread deleted on the Mac (404) or a broken read (500) never holds Send", async () => {
    await expect(reconcileReads([ok([]), fail(new ApiError(404, "Thread not found"))], 1)).resolves.toBe("reconciled");
    await expect(reconcileReads([ok([]), fail(new ApiError(500, "Internal error"))], 1)).resolves.toBe("reconciled");
    await expect(reconcileReads([fail(new Error("parse")), ok({})], 1)).resolves.toBe("reconciled");
  });

  it("only no answer keeps it waiting: a refused read, a gateway, or a read that hangs past its limit", async () => {
    await expect(reconcileReads([ok([]), fail(new TypeError("Load failed"))], 1)).resolves.toBe("retry");
    await expect(reconcileReads([fail(new ApiError(502, "Bad Gateway")), ok({})], 1)).resolves.toBe("retry");
    const hung = reconcileReads([ok([]), hang], 1);
    await vi.advanceTimersByTimeAsync(RECONCILE_READ_MS);
    await expect(hung).resolves.toBe("retry");
  });

  it("a hub that answers its health but keeps hanging one read stops holding Send after a few tries", async () => {
    const results: PromiseSettledResult<unknown>[] = [{ status: "rejected", reason: new DOMException("No answer", "TimeoutError") }];
    expect(reconcileVerdict(results, RECONCILE_MAX_HUNG - 1)).toBe("retry");
    expect(reconcileVerdict(results, RECONCILE_MAX_HUNG)).toBe("reconciled");
  });

  it("from lost to back to Send offered again when the open thread was deleted meanwhile", async () => {
    let up = false;
    vi.stubGlobal("fetch", vi.fn(() => up ? Promise.resolve(new Response("{}", { status: 200 })) : Promise.reject(new TypeError("Load failed"))));
    await checkHub();
    expect(hubReach().kind).toBe("lost");
    up = true;
    await checkHub();
    expect(hubReach().kind).toBe("back");
    expect(reachAllowsSend(hubReach())).toBe(false);
    const { markReconciled } = await import("../src/shared/api/reach.ts");
    if (await reconcileReads([ok([]), fail(new ApiError(404, "Thread not found"))], 1) === "reconciled") markReconciled();
    expect(reachAllowsSend(hubReach())).toBe(true);
  });
});
