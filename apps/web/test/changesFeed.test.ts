import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangesAnswer } from "../src/api.ts";
import type { ChangesPublication } from "../src/types.ts";
import { ChangesFeed, sameContent, type FeedState } from "../src/utils/changesFeed.ts";
import { publication, row, uncommitted, view } from "./changesFixture.ts";

/** Live review on the client (ADR 0058, slice 4): one request per reason to look, and a held page. */
const files = (...names: string[]) => names.map((n) => row(n));
const pub = (revision: number, names: string[], extra: Partial<ChangesPublication> = {}) =>
  publication({ revision, uncommitted: uncommitted(files(...names), { id: `cap-${revision}` }), thread: null, last: null, ...extra });

interface Asked { q: { branch: boolean; fresh: boolean; etag: string | null }; signal: AbortSignal; answer: (a: Partial<ChangesAnswer>) => Promise<void>; fail: (e: Error) => Promise<void> }
function setup() {
  const asked: Asked[] = [];
  const states: FeedState[] = [];
  const env = { visible: true, online: true };
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const feed = new ChangesFeed({
    fetch: (q, signal) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
      asked.push({ q, signal,
        answer: async (a) => { resolve({ changes: null, mark: "e:1", etag: "t", ...a }); await settle(); },
        fail: async (e) => { reject(e); await settle(); } });
    }),
    check: () => undefined, onChange: (s) => states.push(s), visible: () => env.visible, online: () => env.online
  });
  return { feed, asked, states, env, names: () => feed.state().changes?.uncommitted?.files.map((f) => f.path) };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("asking", () => {
  it("joins every trigger of one return to the page into one request", async () => {
    const { feed, asked } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"]), mark: "e:1" });
    feed.hello("e:1");
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    // Foreground, page restore, online and the stream's hello all land together.
    feed.wake();
    feed.wake();
    feed.wake();
    feed.hello("e:4");
    await asked[1]!.answer({ changes: pub(2, ["a", "b"]), mark: "e:4" });
    feed.wake();
    await vi.advanceTimersByTimeAsync(500);
    expect(asked).toHaveLength(2);
  });

  it("asks again only for a mark it has not seen, with one trailing request", async () => {
    const { feed, asked } = setup();
    feed.wake();
    feed.dirty("e:2");
    feed.dirty("e:3");
    await asked[0]!.answer({ changes: pub(1, ["a"]), mark: "e:1" });
    expect(asked).toHaveLength(2);
    await asked[1]!.answer({ changes: pub(2, ["b"]), mark: "e:3" });
    feed.dirty("e:3");
    feed.dirty("e:2");
    expect(asked).toHaveLength(2);
    feed.dirty("e:4");
    expect(asked).toHaveLength(3);
    // Another watch knows nothing about the time before it. A polled folder is always worth a look.
    await asked[2]!.answer({ mark: "e:4" });
    feed.dirty("other:0");
    await asked[3]!.answer({ mark: "other:0" });
    feed.dirty(null);
    expect(asked).toHaveLength(5);
  });

  it("replaces a request that died while the page was away, and drops its late answer", async () => {
    const { feed, asked, names } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"]) });
    feed.dirty("e:2");
    await vi.advanceTimersByTimeAsync(5000);
    feed.wake();
    expect(asked[1]!.signal.aborted).toBe(true);
    await asked[2]!.answer({ changes: pub(3, ["new"]), mark: "e:3" });
    expect(names()).toEqual(["new"]);
    expect(asked).toHaveLength(3);
  });

  it("stays quiet while hidden and keeps the old numbers while it catches up or fails", async () => {
    const { feed, asked, states, env, names } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a", "b"]) });
    env.visible = false;
    feed.wake();
    expect(asked).toHaveLength(1);
    env.visible = true;
    env.online = false;
    await vi.advanceTimersByTimeAsync(2000);
    feed.wake();
    await asked[1]!.fail(new TypeError("Failed to fetch"));
    expect(feed.state()).toMatchObject({ error: "Offline", changes: { revision: 1 } });
    // It retries by itself, more slowly each time.
    await vi.advanceTimersByTimeAsync(2100);
    await asked[2]!.fail(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(2100);
    expect(asked).toHaveLength(3);
    env.online = true;
    feed.wake();
    await asked[3]!.answer({ changes: pub(2, ["c"]) });
    expect(names()).toEqual(["c"]);
    // The retry that was waiting has nothing left to do.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(4);
    expect(states.slice(1).every((s) => s.changes !== null)).toBe(true);
  });

  it("gives up on a hub that does not answer", async () => {
    const { feed, asked } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"]) });
    feed.dirty("e:2");
    await vi.advanceTimersByTimeAsync(20_001);
    expect(feed.state()).toMatchObject({ error: "The hub did not answer.", changes: { revision: 1 } });
  });

  it("corrects a capture that lost a race, and takes 'the same' without new content", async () => {
    const { feed, asked, names } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"], { error: "Checkout changed during capture. Retry." }) });
    await vi.advanceTimersByTimeAsync(2100);
    expect(asked).toHaveLength(2);
    await asked[1]!.answer({ changes: pub(2, ["b"]), etag: "two" });
    feed.dirty("e:9");
    expect(asked[2]!.q.etag).toBe("two");
    await asked[2]!.answer({ changes: null, mark: "e:9" });
    expect(names()).toEqual(["b"]);
    feed.dirty("e:9");
    expect(asked).toHaveLength(3);
  });

  it("keeps the last complete list while a writer wins the race, and says so when it goes on", async () => {
    const { feed, asked, names } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"]) });
    const raced = pub(2, [], { uncommitted: null, raced: true, error: "Checkout changed during capture. Retry." });
    feed.dirty("e:2");
    for (const n of [1, 2]) {
      await asked[n]!.answer({ changes: raced, mark: "e:2" });
      expect(feed.state()).toEqual({ changes: expect.objectContaining({ revision: 1 }), files: 1, moving: true, pending: false, reads: 1 + n, lost: false });
      await vi.advanceTimersByTimeAsync(400);
    }
    await asked[3]!.answer({ changes: raced, mark: "e:2" });
    expect(feed.state()).toMatchObject({ error: expect.stringContaining("last complete"), changes: { revision: 1 } });
    feed.dirty("e:3");
    await asked[4]!.answer({ changes: pub(3, ["a", "b"]), mark: "e:3" });
    expect(names()).toEqual(["a", "b"]);
    expect(feed.state().error).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked).toHaveLength(5);
  });

  it("says that the folder moves from the first word of it until its content is here", async () => {
    const { feed, asked } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"]), mark: "e:1" });
    expect(feed.state().moving).toBe(false);
    feed.dirty("e:1");
    expect(feed.state().moving).toBe(false);
    feed.dirty("e:2");
    expect(feed.state()).toMatchObject({ moving: true, changes: { revision: 1 } });
    // It moves again before the first answer is here.
    feed.dirty("e:3");
    await asked[1]!.answer({ changes: pub(2, ["b"]), mark: "e:2" });
    expect(feed.state().moving).toBe(true);
    // Nothing changed after all.
    await asked[2]!.answer({ changes: null, mark: "e:3" });
    expect(feed.state()).toMatchObject({ moving: false, files: 2 });
  });

  it("counts what it read at a newer moment, also when Git sees the same files", async () => {
    const { feed, asked } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"]), mark: "e:1" });
    feed.live(true);
    feed.hello("e:1");
    expect(feed.state().reads).toBe(1);
    // A file that only got another upper or lower case.
    feed.dirty("e:2");
    await asked[1]!.answer({ changes: null, mark: "e:2" });
    expect(feed.state()).toMatchObject({ reads: 2, moving: false, files: 1 });
    // A new capture of the same files.
    feed.dirty("e:3");
    await asked[2]!.answer({ changes: pub(2, ["a"]), mark: "e:3" });
    expect(feed.state()).toMatchObject({ reads: 3, files: 1, changes: { revision: 2 } });
    // Coming back to a page that missed nothing.
    await vi.advanceTimersByTimeAsync(2000);
    feed.wake();
    await asked[3]!.answer({ changes: null, mark: "e:3" });
    expect(feed.state().reads).toBe(3);
  });

  it("reads again for the hub's own second look, and does not call that a change", async () => {
    const { feed, asked } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"]), mark: "e:1" });
    feed.dirty("e:2", true);
    expect(feed.state().moving).toBe(false);
    await asked[1]!.answer({ changes: null, mark: "e:2" });
    expect(feed.state()).toMatchObject({ moving: false, reads: 2 });
    // A real one that comes meanwhile counts, whatever is said after it.
    feed.dirty("e:3", true);
    feed.dirty("e:4");
    expect(feed.state().moving).toBe(true);
    feed.dirty("e:5", true);
    await asked[2]!.answer({ changes: null, mark: "e:3" });
    expect(feed.state().moving).toBe(true);
    await asked[3]!.answer({ changes: null, mark: "e:5" });
    expect(feed.state()).toMatchObject({ moving: false, reads: 4 });
    // And one more second look while it reads is not one either.
    feed.dirty("e:6", true);
    feed.dirty("e:7", true);
    await asked[4]!.answer({ changes: null, mark: "e:6" });
    expect(feed.state().moving).toBe(false);
    expect(asked).toHaveLength(6);
  });

  it("asks for readable captures when the hub dropped the newest, not when it dropped an old one", async () => {
    const { feed, asked } = setup();
    feed.wake();
    await asked[0]!.answer({ changes: pub(1, ["a"]) });
    feed.setReading(true);
    feed.dirty("e:2");
    await asked[1]!.answer({ changes: pub(2, ["b"]), mark: "e:2" });
    expect(feed.ids()).toEqual(["cap-1", "cap-2"]);
    // What is shown stays for the reader. Who judges the code by it gets the newest (ADR 0081).
    expect(feed.state()).toMatchObject({ changes: { revision: 1 }, files: 2, pending: true, moving: false });
    feed.gone(["cap-1"]);
    expect(asked).toHaveLength(2);
    feed.gone(["cap-2"]);
    expect(asked[2]!.q.etag).toBeNull();
  });
});

describe("without events", () => {
  /** What the page does while no stream is up: every 5 s. */
  const wait = async (feed: ChangesFeed, ms: number) => {
    for (let at = 0; at < ms; at += 5000) { await vi.advanceTimersByTimeAsync(5000); feed.ask(); }
  };
  const start = async () => {
    const t = setup();
    t.feed.wake();
    await t.asked[0]!.answer({ changes: pub(1, ["a"]), mark: "e:1" });
    t.feed.live(true);
    t.feed.hello("e:1");
    return t;
  };

  it("says that a hub that hangs does not answer, however often the page asks", async () => {
    const { feed, asked } = await start();
    feed.live(false);
    await wait(feed, 20_000);
    expect(asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(feed.state()).toMatchObject({ error: "The hub did not answer.", changes: { revision: 1 } });
  });

  it("knows nothing from the moment the stream broke until something was read after it", async () => {
    const { feed, asked } = setup();
    // Opening a page is not a break, also when the stream takes long.
    feed.wake();
    feed.live(false);
    expect(feed.state().lost).toBe(false);
    await asked[0]!.answer({ changes: pub(1, ["a"]), mark: "e:1" });
    feed.live(true);
    feed.dirty("e:2");
    feed.live(false);
    expect(feed.state().lost).toBe(true);
    // This one was asked before the break, and may be older than what the stream could not say.
    await asked[1]!.answer({ changes: null, mark: "e:2" });
    expect(feed.state().lost).toBe(true);
    await wait(feed, 5000);
    await asked[2]!.answer({ changes: null, mark: "e:2" });
    expect(feed.state().lost).toBe(false);
    feed.live(true);
    feed.live(false);
    feed.live(false);
    expect(feed.state().lost).toBe(true);
    feed.live(true);
    expect(feed.state().lost).toBe(false);
  });

  it("counts every answer, because nobody says what else moved", async () => {
    const { feed, asked } = await start();
    feed.live(false);
    await wait(feed, 5000);
    await asked[1]!.answer({ changes: null, mark: "e:1" });
    await wait(feed, 5000);
    await asked[2]!.answer({ changes: null, mark: "e:1" });
    expect(feed.state().reads).toBe(3);
    // The stream is back: it says so itself.
    feed.live(true);
    await wait(feed, 20_000);
    expect(asked).toHaveLength(3);
  });
});

describe("reading", () => {
  const start = async () => {
    const t = setup();
    t.feed.wake();
    await t.asked[0]!.answer({ changes: pub(1, ["a", "b"]) });
    t.feed.setReading(true);
    const next = async (p: ChangesPublication) => {
      t.feed.dirty(`e:${p.revision}`);
      await t.asked.at(-1)!.answer({ changes: p, mark: `e:${p.revision}` });
    };
    return { ...t, next };
  };

  it("holds one publication and applies only the newest complete one", async () => {
    const { feed, names, next } = await start();
    await next(pub(2, ["a", "b", "c"]));
    await next(pub(3, ["b", "c", "d"]));
    expect(feed.state()).toMatchObject({ pending: true, changes: { revision: 1 } });
    // Closing a row does not move anything either: only taking the update does.
    feed.setReading(false);
    await next(pub(4, ["d"]));
    expect(names()).toEqual(["a", "b"]);
    await feed.accept();
    expect(feed.state()).toMatchObject({ pending: false, changes: { revision: 4 } });
    await next(pub(5, ["e"]));
    expect(names()).toEqual(["e"]);
  });

  it("takes the same content quietly and forgets an update that was undone", async () => {
    const { feed, next } = await start();
    await next(pub(2, ["a", "b"]));
    expect(feed.state()).toMatchObject({ pending: false, changes: { revision: 2 } });
    await next(pub(3, ["a"]));
    expect(feed.state().pending).toBe(true);
    await next(pub(4, ["a", "b"]));
    expect(feed.state()).toMatchObject({ pending: false, changes: { revision: 4 } });
  });

  it("goes back to the newest state when the review closes", async () => {
    const { feed, names, next } = await start();
    await next(pub(2, ["z"]));
    feed.release();
    expect(names()).toEqual(["z"]);
    expect(feed.state().pending).toBe(false);
  });

  it("shows an explicit reload at once, after the open rows have their lines", async () => {
    const { feed, asked, names } = await start();
    let ready!: () => void;
    feed.prepare = () => new Promise<void>((r) => { ready = r; });
    const done = feed.reload();
    expect(asked.at(-1)!.q.fresh).toBe(true);
    await asked.at(-1)!.answer({ changes: pub(2, ["c"]), mark: "e:2" });
    expect(names()).toEqual(["a", "b"]);
    ready();
    await done;
    expect(names()).toEqual(["c"]);
  });

  it("keeps an explicit reload explicit when another trigger replaces it", async () => {
    const { feed, asked, names } = await start();
    const done = feed.reload();
    await vi.advanceTimersByTimeAsync(1500);
    feed.wake();
    await asked.at(-1)!.answer({ changes: pub(2, ["c"]), mark: "e:2" });
    await done;
    expect(names()).toEqual(["c"]);
  });

  it("does not relabel what is being read when the connection drops", async () => {
    const { feed, asked, env } = await start();
    env.online = false;
    feed.dirty("e:2");
    await asked.at(-1)!.fail(new TypeError("Failed to fetch"));
    expect(feed.state()).toMatchObject({ behind: "Offline", changes: { revision: 1 } });
    expect(feed.state().error).toBeUndefined();
  });

  it("fetches Branch once when the held publication does not have it", async () => {
    const { feed, asked } = await start();
    feed.setBranch(true);
    feed.setBranch(true);
    expect(asked).toHaveLength(2);
    const branch = { state: "ready" as const, target: "main", view: view("branch", [row("z")]) };
    await asked[1]!.answer({ changes: pub(2, ["a", "b"], { branch }) });
    expect(feed.state().changes?.branch?.state).toBe("ready");
    // Leaving Branch is not a change to what is read.
    expect(sameContent(pub(2, ["a"], { branch }), pub(3, ["a"]))).toBe(true);
    expect(sameContent(pub(2, ["a"]), pub(3, ["b"]))).toBe(false);
  });
});
