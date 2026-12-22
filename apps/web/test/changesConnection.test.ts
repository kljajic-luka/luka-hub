import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followChanges, sleep } from "../src/api.ts";

/** The change stream as a phone sees it (ADR 0058, slice 4): stalls, breaks and trips to the background. */
class Page extends EventTarget {
  visibilityState = "visible";
  listeners = 0;
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) { this.listeners++; super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) { this.listeners--; super.removeEventListener(...args); }
  show(on: boolean) { this.visibilityState = on ? "visible" : "hidden"; this.dispatchEvent(new Event("visibilitychange")); }
}
let page: Page;
let opened: { send: (event: string, mark: string | null, more?: { proof?: string; reread?: boolean }) => void; end: () => void; closed: () => boolean }[];
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  page = new Page();
  opened = [];
  vi.stubGlobal("document", page);
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    let closed = false;
    let out!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => { out = c; }, cancel: () => { closed = true; } });
    init.signal?.addEventListener("abort", () => { closed = true; });
    opened.push({
      send: (event, mark, more) => out.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify({ mark, ...more })}\n\n`)),
      end: () => out.close(), closed: () => closed
    });
    return new Response(body, { status: 200 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function follow() {
  const seen: string[] = [];
  const stop = new AbortController();
  const done = followChanges({ workspaceId: "w", threadId: "t" }, {
    hello: (m) => seen.push(`hello ${m}`), dirty: (m, reread) => seen.push(`${reread ? "reread" : "dirty"} ${m}`), proof: (m) => seen.push(`proof ${m}`), live: (on) => seen.push(`live ${on}`)
  }, stop.signal);
  return { seen, stop, done };
}

describe("the change stream", () => {
  it("passes marks on, and a heartbeat keeps it open", async () => {
    const { seen, stop, done } = follow();
    await settle();
    opened[0]!.send("hello", "e:1");
    opened[0]!.send("git_dirty", "e:2");
    await settle();
    expect(seen).toEqual(["live true", "hello e:1", "dirty e:2"]);
    for (let n = 0; n < 6; n++) { await vi.advanceTimersByTimeAsync(10_000); opened[0]!.send("ping", null); await settle(); }
    expect(opened).toHaveLength(1);
    stop.abort();
    await settle();
    await done;
    expect(opened[0]!.closed()).toBe(true);
    expect(page.listeners).toBe(0);
  });

  it("tells a file that moved from the hub reading once more", async () => {
    const { seen, stop, done } = follow();
    await settle();
    opened[0]!.send("git_dirty", "e:2", { reread: true });
    opened[0]!.send("git_dirty", "e:3");
    await settle();
    expect(seen).toEqual(["reread e:2", "dirty e:3"]);
    stop.abort();
    await settle();
    await done;
  });

  it("passes on where the hub's own check stands, whatever the event", async () => {
    const { seen, stop, done } = follow();
    await settle();
    opened[0]!.send("hello", "e:1", { proof: "p:1" });
    opened[0]!.send("proof", null, { proof: "p:2" });
    opened[0]!.send("ping", null, { proof: "p:2" });
    await settle();
    expect(seen.filter((what) => what.startsWith("proof"))).toEqual(["proof p:1", "proof p:2", "proof p:2"]);
    stop.abort();
    await settle();
    await done;
  });

  it("replaces a stream that is open and silent, and one that broke", async () => {
    const { seen, stop, done } = follow();
    await settle();
    opened[0]!.send("hello", "e:1");
    await vi.advanceTimersByTimeAsync(26_000);
    expect(opened[0]!.closed()).toBe(true);
    expect(seen.at(-1)).toBe("live false");
    expect(opened).toHaveLength(2);
    opened[1]!.send("hello", "e:5");
    await settle();
    expect(seen.slice(-2)).toEqual(["live true", "hello e:5"]);
    opened[1]!.end();
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened).toHaveLength(3);
    stop.abort();
    await settle();
    await done;
  });

  it("closes in the background, reopens on return, and leaves no listener behind", async () => {
    const { stop, done } = follow();
    const add = vi.spyOn(stop.signal, "addEventListener");
    const remove = vi.spyOn(stop.signal, "removeEventListener");
    await settle();
    const steady = page.listeners;
    for (let n = 0; n < 20; n++) {
      page.show(false);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(opened).toHaveLength(n + 1);
      expect(opened[n]!.closed()).toBe(true);
      page.show(true);
      await settle();
    }
    expect(opened).toHaveLength(21);
    expect(page.listeners).toBe(steady);
    // Only the connection that is open now still listens for the end.
    expect(add.mock.calls.length - remove.mock.calls.length).toBe(1);
    stop.abort();
    await settle();
    await done;
  });

  it("sleep takes its abort listener with it", async () => {
    const { signal } = new AbortController();
    const remove = vi.spyOn(signal, "removeEventListener");
    const nap = sleep(50, signal);
    await vi.advanceTimersByTimeAsync(50);
    await nap;
    expect(remove).toHaveBeenCalledOnce();
  });
});
