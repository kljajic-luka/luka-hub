import { describe, expect, it } from "vitest";
import { WatchStore } from "../src/watch/store.js";

function clock(start = "2026-12-09T06:00:00.000Z") {
  let t = Date.parse(start);
  return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
}

describe("WatchStore", () => {
  it("records an observation once per idempotency key and refreshes last_seen_at", () => {
    const c = clock();
    const store = new WatchStore(":memory:", c.now);
    const obs = { collector: "ci" as const, subject: "ci:a/b@main:CI", idempotencyKey: "ci:a/b:1:completed:success", status: "ok" as const, data: { runId: 1 } };
    expect(store.record(obs).inserted).toBe(true);
    c.advance(5 * 60_000);
    const again = store.record(obs);
    expect(again.inserted).toBe(false);
    expect(again.record.observedAt).toBe("2026-12-09T06:00:00.000Z");
    expect(again.record.lastSeenAt).toBe("2026-12-09T06:05:00.000Z");
    expect(store.countObservations("ci")).toBe(1);
  });

  it("returns the most recently seen observation per subject", () => {
    const c = clock();
    const store = new WatchStore(":memory:", c.now);
    const base = { collector: "ci" as const, subject: "ci:a/b@main:CI", status: "ok" as const, data: {} };
    store.record({ ...base, idempotencyKey: "run-1" });
    c.advance(1000);
    store.record({ ...base, idempotencyKey: "run-2", status: "fail" });
    c.advance(1000);
    store.record({ ...base, subject: "ci:a/b@main:Lint", idempotencyKey: "lint-1" });
    const latest = store.latest("ci");
    expect(latest.map((o) => [o.subject, o.idempotencyKey])).toEqual([
      ["ci:a/b@main:CI", "run-2"],
      ["ci:a/b@main:Lint", "lint-1"]
    ]);
    // Seeing run-1 again (e.g. the state flipped back) makes it the latest.
    c.advance(1000);
    store.record({ ...base, idempotencyKey: "run-1" });
    expect(store.latest("ci")[0].idempotencyKey).toBe("run-1");
  });

  it("caches HTTP bodies by URL with their ETag", () => {
    const store = new WatchStore(":memory:");
    expect(store.getHttpCache("u")).toBeNull();
    store.putHttpCache("u", 'W/"1"', [{ a: 1 }]);
    store.putHttpCache("u", 'W/"2"', [{ a: 2 }]);
    expect(store.getHttpCache("u")).toMatchObject({ etag: 'W/"2"', body: [{ a: 2 }] });
  });

  it("keeps one brief per date, logs every verdict and claims the push once", () => {
    const store = new WatchStore(":memory:");
    const first = store.insertBrief({ date: "2026-12-09", headline: "h1", level: "ok", markdown: "# one", data: { n: 1 } });
    const second = store.insertBrief({ date: "2026-12-09", headline: "h2", level: "fail", markdown: "# two", data: { n: 2 } });
    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(second.brief.headline).toBe("h1");

    expect(store.claimPush("2026-12-09")).toBe(true);
    expect(store.claimPush("2026-12-09")).toBe(false);
    store.setPushResult("2026-12-09", "sent");
    expect(store.getBrief("2026-12-09")?.pushStatus).toBe("sent");

    store.setVerdict("2026-12-09", { verdict: "rejected", reason: "noise" });
    const edited = store.setVerdict("2026-12-09", { verdict: "edited", editedMarkdown: "# mine", via: "card" });
    expect(edited).toMatchObject({ status: "edited", editedMarkdown: "# mine", reason: null });
    expect(store.listVerdicts("2026-12-09").map((v) => v.verdict)).toEqual(["rejected", "edited"]);
    expect(store.setVerdict("2026-12-10", { verdict: "approved" })).toBeNull();
    expect(store.latestBrief()?.date).toBe("2026-12-09");
  });
});
