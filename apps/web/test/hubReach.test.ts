import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HUB_REACH_OK,
  hubReachReduce,
  isTransportFailure,
  reachLine,
  reachRetryDelay,
  type HubReach,
  type ReachFacts
} from "../src/shared/api/hubReach.ts";
import { checkHub, hubReach, markReconciled, noteHubFailure, resetHubReachForTest, setReachWatch, trackHub } from "../src/shared/api/reach.ts";
import { ApiError } from "../src/shared/api/client.ts";

const facts: ReachFacts = { host: "Mac", unconfirmedSend: false, running: null, draft: false };
const lost: HubReach = { kind: "lost", cause: "silent", since: 1, checking: false, attempts: 1 };

describe("hub reach (F64)", () => {
  it("a failed check is a loss; an answer after it is a return that waits to be reconciled", () => {
    const gone = hubReachReduce(HUB_REACH_OK, { type: "probeFail", at: 10 });
    expect(gone).toMatchObject({ kind: "lost", cause: "silent", since: 10, attempts: 1 });
    const again = hubReachReduce(gone, { type: "probeFail", at: 20 });
    expect(again).toMatchObject({ since: 10, attempts: 2 });
    const back = hubReachReduce(again, { type: "heard", at: 30 });
    expect(back.kind).toBe("back");
    expect(hubReachReduce(back, { type: "heard", at: 31 }).kind).toBe("back");
    expect(hubReachReduce(back, { type: "reconciled", at: 32 })).toEqual(HUB_REACH_OK);
  });

  it("a check while all is well changes nothing anyone sees", () => {
    expect(hubReachReduce(HUB_REACH_OK, { type: "probe", at: 1 })).toBe(HUB_REACH_OK);
    expect(hubReachReduce(HUB_REACH_OK, { type: "heard", at: 1 })).toBe(HUB_REACH_OK);
    expect(hubReachReduce(HUB_REACH_OK, { type: "reconciled", at: 1 })).toBe(HUB_REACH_OK);
  });

  it("the phone's own network loss shows at once, and its return only starts a check", () => {
    const off = hubReachReduce(HUB_REACH_OK, { type: "offline", at: 5 });
    expect(off).toMatchObject({ kind: "lost", cause: "offline", since: 5 });
    const on = hubReachReduce(off, { type: "online", at: 6 });
    expect(on).toMatchObject({ kind: "lost", cause: "silent" });
  });

  it("retries are spaced 2, 4, 8 then 15 seconds", () => {
    expect([1, 2, 3, 4, 9].map(reachRetryDelay)).toEqual([2_000, 4_000, 8_000, 15_000, 15_000]);
  });

  it("says the Mac is unreachable and what is known, never an engine", () => {
    expect(reachLine(HUB_REACH_OK, facts)).toBeNull();
    expect(reachLine(lost, facts)?.text).toBe("Mac unreachable");
    expect(reachLine(lost, { ...facts, draft: true })?.text).toBe("Mac unreachable · Draft kept here");
    expect(reachLine(lost, { ...facts, draft: true, unconfirmedSend: true })?.text).toBe("Mac unreachable · Message not confirmed");
    expect(reachLine(lost, { ...facts, running: { lastStep: "Editing key.ts" } })?.text).toBe("Mac unreachable · Last seen · Editing key.ts");
    expect(reachLine(lost, { ...facts, running: { lastStep: null } })?.text).toBe("Mac unreachable · Run not confirmed");
    expect(reachLine({ ...lost, cause: "offline" }, { ...facts, draft: true })?.text).toBe("Offline · Draft kept here");
    expect(reachLine(lost, { ...facts, host: "Hub" })?.text).toBe("Hub unreachable");
    expect(reachLine({ ...lost, checking: true }, facts)).toEqual({ text: "Mac unreachable · Checking…", announce: "" });
    expect(reachLine({ ...HUB_REACH_OK, kind: "back" }, facts)?.text).toBe("Reconnected · Checking what arrived");
    for (const name of ["Claude", "Codex", "Antigravity", "Grok"]) {
      expect(JSON.stringify(reachLine(lost, { ...facts, draft: true, running: { lastStep: null } }))).not.toContain(name);
    }
  });

  it("only a failure of the connection counts, never an answer or our own cancel", () => {
    expect(isTransportFailure(new TypeError("Load failed"))).toBe(true);
    expect(isTransportFailure(new TypeError("Failed to fetch"))).toBe(true);
    expect(isTransportFailure(new TypeError("NetworkError when attempting to fetch resource."))).toBe(true);
    expect(isTransportFailure(Object.assign(new Error("signal timed out"), { name: "TimeoutError" }))).toBe(true);
    expect(isTransportFailure(new ApiError(0, "Lost connection to the hub"))).toBe(true);
    expect(isTransportFailure(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBe(false);
    expect(isTransportFailure(new ApiError(502, "Bad Gateway"))).toBe(true);
    expect(isTransportFailure(new ApiError(504, "Gateway Timeout"))).toBe(true);
    expect(isTransportFailure(new ApiError(500, "boom"))).toBe(false);
    expect(isTransportFailure(new ApiError(401, "Unauthorized"))).toBe(false);
    expect(isTransportFailure(new TypeError("x is not a function"))).toBe(false);
  });
});

describe("hub reach driver", () => {
  const calls: string[] = [];
  let answer: "ok" | "refuse" | "hang" = "ok";
  beforeEach(() => {
    vi.useFakeTimers();
    resetHubReachForTest();
    calls.length = 0;
    answer = "ok";
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (answer === "refuse") return Promise.reject(new TypeError("Load failed"));
      if (answer === "hang") {
        return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("timed out"), { name: "TimeoutError" }))));
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    }));
  });
  afterEach(() => {
    resetHubReachForTest();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("a refused call is checked at once, and Try again asks only /api/health", async () => {
    answer = "refuse";
    noteHubFailure(new TypeError("Load failed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(hubReach().kind).toBe("lost");
    await checkHub();
    await checkHub();
    expect(calls.every((c) => c === "GET /api/health")).toBe(true);
    answer = "ok";
    await checkHub();
    expect(hubReach().kind).toBe("back");
    markReconciled();
    expect(hubReach().kind).toBe("ok");
    expect(calls.some((c) => c.includes("/api/chat") || c.includes("/api/accounts"))).toBe(false);
  });

  it("a paused Mac: a call out 3 s starts one check, and 3 s without its answer is a loss", async () => {
    answer = "hang";
    void trackHub(fetch("/api/activity") as Promise<Response>).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(2_900);
    expect(calls).toEqual(["GET /api/activity"]);
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toEqual(["GET /api/activity", "GET /api/health"]);
    expect(hubReach().kind).toBe("ok");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(hubReach()).toMatchObject({ kind: "lost", cause: "silent" });
  });

  it("while lost it checks again 2, 4 and 8 s later, and nothing else", async () => {
    answer = "refuse";
    await checkHub();
    expect(hubReach().kind).toBe("lost");
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(4_000);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(calls).toEqual(Array(4).fill("GET /api/health"));
  });

  it("typing asks the hub nothing, so a watched draft checks a silent hub after 5 s", async () => {
    setReachWatch(true);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(calls).toEqual([]);
    answer = "hang";
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toEqual(["GET /api/health"]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(hubReach().kind).toBe("lost");
    setReachWatch(false);
  });

  it("an answer of any status is the hub answering", async () => {
    answer = "refuse";
    await checkHub();
    expect(hubReach().kind).toBe("lost");
    answer = "ok";
    await trackHub(fetch("/api/threads") as Promise<Response>);
    expect(hubReach().kind).toBe("back");
  });
});
