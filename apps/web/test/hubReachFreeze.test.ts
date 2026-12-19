import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECONCILE_READ_MS } from "../src/shared/api/hubReach.ts";
import { hubReach, reconcileReads, resetHubReachForTest, setReachWatch, trackHub } from "../src/shared/api/reach.ts";

// F64: one call that hangs (a slow read, a reconcile read) must not hide a later Mac freeze.
let frozen = false;
const hangUntilAborted = (init?: RequestInit) => new Promise<Response>((_, reject) =>
  init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new DOMException("aborted", "AbortError"))));

describe("a hung call never hides a later freeze (F64)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHubReachForTest();
    frozen = false;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      if (frozen || url === "/api/hung") return hangUntilAborted(init);
      return Promise.resolve(new Response("{}", { status: 200 }));
    }));
  });
  afterEach(() => { resetHubReachForTest(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("a later call into a frozen Mac is checked within a few seconds while an older one still hangs", async () => {
    void trackHub(fetch("/api/hung") as Promise<Response>).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(3_000);
    // The slow call asked once; the Mac answered, so all is well and the old call stays out.
    expect(hubReach().kind).toBe("ok");
    await vi.advanceTimersByTimeAsync(20_000);
    await trackHub(fetch("/api/threads") as Promise<Response>);
    frozen = true;
    void trackHub(fetch("/api/threads") as Promise<Response>).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(3_000 + 3_000);
    expect(hubReach()).toMatchObject({ kind: "lost", cause: "silent" });
  });

  it("the idle watch still checks a silent Mac while an older call hangs", async () => {
    void trackHub(fetch("/api/hung") as Promise<Response>).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(hubReach().kind).toBe("ok");
    frozen = true;
    setReachWatch(true);
    await vi.advanceTimersByTimeAsync(5_000 + 3_000);
    expect(hubReach().kind).toBe("lost");
    setReachWatch(false);
  });

  it("a reconcile read past its limit is aborted, not left out", async () => {
    let seen: AbortSignal | undefined;
    const round = reconcileReads([(signal) => { seen = signal; return fetch("/api/hung", { signal }); }], 1);
    await vi.advanceTimersByTimeAsync(RECONCILE_READ_MS);
    await expect(round).resolves.toBe("retry");
    expect(seen?.aborted).toBe(true);
    expect((seen?.reason as DOMException | undefined)?.name).toBe("TimeoutError");
  });
});
