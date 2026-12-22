import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangeHistory } from "../src/changeHistory.js";
import { CheckoutWatches, type CheckoutWatch, type WatchOptions } from "../src/checkoutWatch.js";
import { HubDatabase } from "../src/db.js";
import { LiveChanges } from "../src/liveChanges.js";
import { Reviews, type Selection } from "../src/uncommitted.js";

/** Live review (ADR 0058, slice 4): one watch per visible folder, and captures only when needed. */
const identity = ["-c", "user.name=QA", "-c", "user.email=qa@example.invalid"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", [...identity, ...args], { cwd, encoding: "utf8" });
let base: string, root: string, linked: string, open: CheckoutWatches[];

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "live-")));
  root = path.join(base, "repo");
  linked = path.join(base, "linked");
  open = [];
  await fs.mkdir(path.join(root, "src"), { recursive: true });
  git(root, "init", "-qb", "main");
  await fs.writeFile(path.join(root, ".gitignore"), "dist/\n*.log\n");
  await fs.writeFile(path.join(root, "src/a.ts"), "one\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "seed");
  git(root, "worktree", "add", "-qb", "topic", linked);
  git(root, "branch", "other");
});
afterEach(async () => {
  for (const w of open) w.close();
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
});

/** A callback for `watch` sees what the system reports, in the order it reports it. */
type Report = (event: string, name: string | null) => void;
/** Every real event this test's watches got: which folder, which name. */
let heard: { dir: string; name: string | null }[];
const observed = ((dir: string, opts: object, on: Report) =>
  nodeFs.watch(dir, opts, (event, name) => { heard.push({ dir, name: name === null ? null : String(name) }); on(event, name === null ? null : String(name)); })) as never;
beforeEach(() => { heard = []; });

/** Real watches of the real file system, with short times. The clock is real too, so nothing here asserts how long something took. */
const watches = (opts: WatchOptions = {}) => {
  const w = new CheckoutWatches({ quietMs: 20, gapMs: 60, lingerMs: 60_000, auditMs: 60_000, pollMs: 80, canaryRoot: base, watch: observed, ...opts });
  open.push(w);
  return w;
};

/**
 * Waits until everything done so far was reported and dealt with. The system reports in order, so
 * a file written now into the watch's own canary folder arrives after all of it. No guess at how
 * long events take, which is what made these tests fail on a busy Mac.
 */
let barriers = 0;
const settled = async (watch: CheckoutWatch) => {
  // Twice: one batch can hand the canary over before the folder it shares the batch with.
  for (let i = 0; i < 2; i++) {
    const canary = heard.findLast((e) => path.basename(e.dir).startsWith("luka-watch-"))!.dir;
    const name = `barrier-${++barriers}`;
    await fs.writeFile(path.join(canary, name), "");
    await vi.waitFor(() => expect(heard.some((e) => e.dir === canary && e.name === name)).toBe(true), { timeout: 15_000, interval: 5 });
  }
  await vi.waitFor(() => expect(watch.busy).toBe(false), { timeout: 15_000, interval: 5 });
};

/** Follow a folder and count what it reports for one piece of work. */
const follow = async (w: CheckoutWatches, cwd: string) => {
  const watch = (await w.get(cwd))!;
  /** One entry each time readers were told: whether the watch only looked again to be sure. */
  const said: boolean[] = [];
  const stop = watch.subscribe((reread) => { said.push(reread); });
  // Setting up the repository can still be arriving.
  await settled(watch);
  const says = async (work: () => unknown) => { const from = said.length; await work(); await settled(watch); return said.slice(from); };
  return { watch, stop, says, during: async (work: () => unknown) => (await says(work)).length };
};

describe("the checkout watch, on the real file system", () => {
  it("reports edits, commits, staging and its target branch, and nothing else", async () => {
    const { watch, during } = await follow(watches(), linked);
    expect(watch.mode).toBe("watching");
    const mark = watch.mark();
    expect(await during(() => fs.writeFile(path.join(linked, "src/a.ts"), "two\n"))).toBeGreaterThan(0);
    expect(watch.mark()).not.toBe(mark);
    expect(await during(() => fs.writeFile(path.join(linked, "new.ts"), "new\n"))).toBeGreaterThan(0);
    expect(await during(() => git(linked, "add", "."))).toBeGreaterThan(0);
    expect(await during(() => git(linked, "commit", "-qm", "work"))).toBeGreaterThan(0);
    // The main folder's commit moves the branch this thread is compared with.
    expect(await during(() => git(root, "commit", "-q", "--allow-empty", "-m", "upstream"))).toBeGreaterThan(0);
    // Object churn, another thread's branch, lock files and ignored output stay quiet.
    expect(await during(() => git(root, "update-ref", "refs/heads/other", git(root, "rev-parse", "HEAD").trim()))).toBe(0);
    expect(await during(() => git(linked, "hash-object", "-w", "src/a.ts"))).toBe(0);
    expect(await during(() => fs.writeFile(path.join(linked, "debug.log"), "x"))).toBe(0);
    expect(await during(async () => {
      await fs.mkdir(path.join(linked, "dist/deep"), { recursive: true });
      for (let i = 0; i < 400; i++) await fs.writeFile(path.join(linked, `dist/deep/${i}.js`), "x");
    })).toBe(0);
    // Quiet because they were looked at and set aside, not because nothing arrived.
    expect(heard.some((e) => e.name === "debug.log")).toBe(true);
    expect(heard.some((e) => e.name?.startsWith("dist"))).toBe(true);
  }, 60_000);

  it("still reports a tracked file inside an ignored folder, and a change of what is ignored", async () => {
    await fs.mkdir(path.join(linked, "dist"));
    await fs.writeFile(path.join(linked, "dist/kept.js"), "x\n");
    git(linked, "add", "-f", "dist/kept.js");
    const { during } = await follow(watches(), linked);
    expect(await during(() => fs.writeFile(path.join(linked, "dist/other.js"), "x"))).toBe(0);
    expect(await during(() => fs.writeFile(path.join(linked, "dist/kept.js"), "y\n"))).toBeGreaterThan(0);
    expect(await during(() => fs.writeFile(path.join(linked, ".gitignore"), "*.log\n"))).toBeGreaterThan(0);
    expect(await during(() => fs.writeFile(path.join(linked, "dist/other.js"), "z"))).toBeGreaterThan(0);
  }, 60_000);

  // Before a check the hub clones the folder (ADR 0081), and macOS reports that on the folder itself.
  it.runIf(process.platform === "darwin")("only looks again when the folder was cloned, and still reports an edit beside the clone", async () => {
    const { watch, says } = await follow(watches(), linked);
    // The call `proof/copy_code.py` makes.
    const clone = (to: string) => execFileSync("python3", ["-Ic",
      "import ctypes, os, sys; sys.exit(ctypes.CDLL(None).clonefile(*map(os.fsencode, sys.argv[1:]), 0))", linked, path.join(base, to)]);
    const mark = watch.mark();
    const cloned = await says(() => clone("copy"));
    expect(heard.some((e) => e.dir === linked && e.name === "linked")).toBe(true);
    expect(cloned.length).toBeGreaterThan(0);
    expect(cloned).not.toContain(false);
    expect(watch.mark()).not.toBe(mark);
    expect(await says(() => { clone("again"); return fs.writeFile(path.join(linked, "src/a.ts"), "two\n"); })).toContain(false);
  }, 60_000);

  it("reports an entry that has the folder's own name, also when it goes", async () => {
    const { says } = await follow(watches(), linked);
    const own = path.join(linked, "linked");
    expect(await says(() => fs.writeFile(own, "one\n"))).toContain(false);
    expect(await says(() => fs.writeFile(own, "two\n"))).toContain(false);
    expect(await says(() => fs.rm(own))).toContain(false);
    expect(await says(async () => { await fs.mkdir(own); await fs.writeFile(path.join(own, "a.ts"), "one\n"); })).toContain(false);
    expect(await says(() => fs.rm(own, { recursive: true }))).toContain(false);
  }, 60_000);

  it("marks other folders as changed when the shared event stream restarts", async () => {
    const w = watches();
    const watch = (await w.get(linked))!;
    let told = 0;
    watch.subscribe(() => { told++; });
    await settled(watch);
    const from = told;
    await w.get(root);
    await vi.waitFor(() => expect(told).toBeGreaterThan(from), { timeout: 15_000 });
  });

  it("polls when a watch starts but delivers nothing", async () => {
    const silent = (() => ({ on: () => undefined, close: () => undefined })) as never;
    expect((await watches({ watch: silent }).get(linked))!.mode).toBe("polling");
  });

  it("gives a replaced folder a new watch", async () => {
    const w = watches();
    const first = await w.get(linked);
    git(root, "worktree", "remove", "--force", linked);
    expect(await w.get(linked)).toBeNull();
    git(root, "worktree", "add", "-q", linked, "topic");
    const second = await w.get(linked);
    expect(second?.mark()).not.toBe(first?.mark());
  });
});

/**
 * When to tell, how often, and when to stop: on a clock the test moves, with events the test
 * sends. Commits of this worktree stand in for any change, because they need no Git process.
 */
describe("the checkout watch, on a clock the test moves", () => {
  let reports: Map<string, Report>, closed: number;
  const watch = ((dir: string, _opts: object, on: Report) => {
    reports.set(dir, on);
    // The canary folder is added last and proves that this watch delivers.
    if (path.basename(dir).startsWith("luka-watch-")) setImmediate(() => on("change", "canary"));
    return { on: () => undefined, close: () => { closed++; } };
  }) as never;
  beforeEach(() => {
    reports = new Map();
    closed = 0;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  });
  afterEach(() => { vi.useRealTimers(); });

  /** Opening a folder runs Git and writes files, so let real work finish while the clock ticks. */
  const opened = async (w: CheckoutWatches, dir = linked) => {
    let done = false;
    const result = w.get(dir).finally(() => { done = true; });
    while (!done) await vi.advanceTimersByTimeAsync(1);
    return (await result)!;
  };
  /** Subscribe and note the time of every notification, counted from the first event. */
  const listen = async (opts: WatchOptions) => {
    const w = watches({ watch, ...opts });
    const it = await opened(w);
    // Past the gap after opening, so the first event is free to go out.
    await vi.advanceTimersByTimeAsync(5000);
    const start = Date.now();
    const told: number[] = [];
    const stop = it.subscribe(() => { told.push(Date.now() - start); });
    const commit = () => reports.get(git(linked, "rev-parse", "--absolute-git-dir").trim())!("change", "HEAD");
    return { w, it, told, stop, commit };
  };

  it("turns one burst into one notification after a short quiet", async () => {
    const { it, told, commit } = await listen({ quietMs: 20, gapMs: 150 });
    const mark = it.mark();
    for (let i = 0; i < 10; i++) commit();
    expect(it.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(19);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(told).toEqual([20]);
    expect(it.mark()).not.toBe(mark);
    expect(it.busy).toBe(false);
  });

  it("says when it only looks again to be sure, and not when something happened as well", async () => {
    const { w, it } = await listen({ auditMs: 60_000 });
    const said: boolean[] = [];
    it.subscribe((reread) => { said.push(reread); });
    const mark = it.mark();
    await opened(w, root);
    await vi.advanceTimersByTimeAsync(2000);
    expect(said).toEqual([true]);
    // Readers are behind all the same, so they do ask.
    expect(it.mark()).not.toBe(mark);
    // The first goes out at once. The others share the next notification, and one of them was a change.
    it.reread();
    it.reread();
    it.touch();
    it.reread();
    await vi.advanceTimersByTimeAsync(2000);
    expect(said).toEqual([true, true, false]);
    it.reread();
    expect(said).toEqual([true, true, false, true]);
  });

  /** What readers are told about a batch of events of the folder: `true` is only one more look. */
  const says = async (it: CheckoutWatch, ...names: string[]) => {
    const said: boolean[] = [];
    const stop = it.subscribe((reread) => { said.push(reread); });
    for (const name of names) reports.get(linked)!("rename", name);
    // Git is asked about files, so let real work finish while the clock ticks.
    while (it.busy) await vi.advanceTimersByTimeAsync(5);
    stop();
    return said;
  };

  it("takes an event of the folder itself for no change, unless something in it moved as well", async () => {
    const { it } = await listen({});
    expect(await says(it, "linked")).toEqual([true]);
    expect(await says(it, "linked", "debug.log")).toEqual([true]);
    expect(await says(it, "linked", "src/a.ts")).toEqual([false]);
    // Another name is never the folder, also when that file is already gone.
    expect(await says(it, "src/gone.ts")).toEqual([false]);
  });

  it("knows an entry with the folder's own name, also once it is gone", async () => {
    const own = path.join(linked, "linked");
    const { it, w } = await listen({});
    // A link to nowhere is an entry too.
    await fs.symlink("nowhere", own);
    expect(await says(it, "linked")).toEqual([false]);
    await fs.rm(own);
    expect(await says(it, "linked")).toEqual([false]);
    // It was there before the watch, and going is the first thing it does.
    w.close();
    await fs.writeFile(own, "one\n");
    const next = await listen({});
    await fs.rm(own);
    expect(await says(next.it, "linked")).toEqual([false]);
  });

  it("coalesces a steady writer instead of postponing it", async () => {
    const { told, commit } = await listen({ quietMs: 20, gapMs: 150 });
    for (let i = 0; i < 60; i++) { commit(); await vi.advanceTimersByTimeAsync(10); }
    await vi.advanceTimersByTimeAsync(1000);
    // Never quiet for 20 ms, so the first goes out after five times that, then one per gap and a last one.
    expect(told[0]).toBe(100);
    expect(told.slice(1).every((at, i) => at - told[i]! >= 150)).toBe(true);
    expect(told.length).toBeGreaterThanOrEqual(4);
    expect(told.length).toBeLessThanOrEqual(5);
    expect(told.at(-1)).toBeGreaterThanOrEqual(590);
  });

  it("polls at a bounded rate when watching fails, and never claims to be current", async () => {
    const broken = (() => { throw Object.assign(new Error("no space"), { code: "ENOSPC" }); }) as never;
    const w = watches({ watch: broken, pollMs: 80, lingerMs: 300 });
    const it = await opened(w);
    expect(it.mode).toBe("polling");
    expect(it.mark()).toBeNull();
    let told = 0;
    const stop = it.subscribe(() => { told++; });
    await vi.advanceTimersByTimeAsync(800);
    expect(told).toBe(10);
    stop();
    await vi.advanceTimersByTimeAsync(301);
    expect(w.stats().open).toBe(0);
  });

  it("is shared by every reader of a folder and stops when nobody looks", async () => {
    const w = watches({ watch, lingerMs: 300 });
    const a = await opened(w);
    const stopA = a.subscribe(() => undefined);
    expect(await w.get(path.join(linked, "src", ".."))).toBe(a);
    const stopB = a.subscribe(() => undefined);
    expect(w.stats()).toEqual({ open: 1, watching: 1, readers: 2 });
    const mark = a.mark();
    stopA();
    stopB();
    await vi.advanceTimersByTimeAsync(299);
    // A quick return finds it still running, and starts the wait again.
    expect(await w.get(linked)).toBe(a);
    await vi.advanceTimersByTimeAsync(299);
    expect(w.stats().open).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.stats()).toEqual({ open: 0, watching: 0, readers: 0 });
    expect(closed).toBe(reports.size);
    vi.useRealTimers();
    await vi.waitFor(() => expect(nodeFs.readdirSync(base).filter((n) => n.startsWith("luka-watch-"))).toEqual([]));
    expect((await w.get(linked))!.mark()).not.toBe(mark);
  });
});

describe("shared publications", () => {
  const setup = (opts: WatchOptions = {}) => {
    const db = new HubDatabase(":memory:");
    db.upsertWorkspace({ id: "w", name: "W", path: root, kind: "repo" } as never);
    const thread = db.createThread({ workspaceId: "w", title: "T", activeAgent: "claude" } as never);
    const reviews = new Reviews(60_000, undefined, path.join(base, "store"));
    const history = new ChangeHistory({ store: db.changeHistory, reviews });
    const w = watches(opts);
    const live = new LiveChanges({ history, reviews, watches: w });
    const s: Selection = { workspaceId: "w", threadId: thread.id, root, cwd: linked, branch: "topic" };
    return { db, reviews, history, live, s, w, get: (fresh = false) => live.publish(s, { legacy: false }, fresh) };
  };

  it("captures once for every tab and device until something changes", async () => {
    const { live, get, history, s, w } = setup();
    const watch = (await w.get(linked))!;
    await settled(watch);
    const [a, b] = await Promise.all([get(), get()]);
    expect(b.publication.revision).toBe(a.publication.revision);
    for (let i = 0; i < 5; i++) expect((await get()).mark).toBe(a.mark);
    expect(live.counts.captured).toBe(1);
    await fs.writeFile(path.join(linked, "src/a.ts"), "changed\n");
    await settled(watch);
    const after = await get();
    expect(after.publication.uncommitted!.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(after.publication.revision).toBeGreaterThan(a.publication.revision);
    // Saved history moves without a file event: the old answer is not served again.
    await history.track(s, s.threadId!);
    expect((await get()).publication.thread!.state).toBe("ready");
    expect(live.counts.captured).toBe(3);
    await get(true);
    expect(live.counts.captured).toBe(4);
  });

  it("runs one capture at a time with one trailing rerun", async () => {
    const { reviews, live, get, s, w } = setup();
    await get();
    let running = 0, most = 0, total = 0;
    /** Captures wait here until the test has asked for everything it wants to overlap. */
    let gate: Promise<unknown> = Promise.resolve();
    const capture = reviews.capture.bind(reviews);
    vi.spyOn(reviews, "capture").mockImplementation(async (...args) => {
      most = Math.max(most, ++running);
      total++;
      try { await gate; return await capture(...args); } finally { running--; }
    });
    const held = () => { let go!: () => void; gate = new Promise<void>((r) => { go = r; }); return go; };
    const asked = () => live.counts.captured + live.counts.reused;
    const main: Selection = { ...s, threadId: null, branch: null, cwd: root };

    let go = held();
    const before = asked();
    const waits = [];
    for (let i = 0; i < 12; i++) {
      await w.touch(linked);
      waits.push(get());
      await vi.waitFor(() => expect(asked()).toBe(before + i + 1), { timeout: 15_000, interval: 1 });
    }
    go();
    await Promise.all(waits);
    expect(most).toBe(1);
    expect(total).toBe(2);
    // Another thread in the same folder waits too. Another folder does not.
    await w.touch(linked);
    await Promise.all([get(), live.publish({ ...s, threadId: null }, { legacy: false })]);
    expect(most).toBe(1);
    go = held();
    const both = Promise.all([get(true), live.publish(main, { legacy: false }, true)]);
    await vi.waitFor(() => expect(running).toBe(2), { timeout: 15_000, interval: 1 });
    go();
    await both;
    expect(most).toBe(2);
  });

  it("reads again every time when the folder is only polled", async () => {
    const { live, get } = setup({ watch: (() => { throw new Error("no"); }) as never });
    expect((await get()).mark).toBeNull();
    await fs.writeFile(path.join(linked, "src/a.ts"), "unseen\n");
    expect((await get()).publication.uncommitted!.changedCount).toBe(1);
    expect(live.counts).toEqual({ captured: 2, reused: 0 });
  });

  it("does not keep an answer that failed", async () => {
    const { reviews, live, get } = setup();
    vi.spyOn(reviews, "capture").mockRejectedValueOnce(new Error("busy"));
    expect((await get()).publication.error).toBeTruthy();
    expect((await get()).publication.error).toBeNull();
    expect(live.counts.captured).toBe(2);
  });
});

describe("captures a page holds", () => {
  const s = (): Selection => ({ workspaceId: "w", threadId: "t", root, cwd: linked, branch: "topic" });
  const edit = async (text: string) => fs.writeFile(path.join(linked, "src/a.ts"), text);
  // Leases run on a clock the test moves, so a slow machine cannot expire one between two renewals.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
  afterEach(() => { vi.useRealTimers(); });
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  it("stay readable past their lease for as long as one page holds them, and go when the last lets go", async () => {
    const r = new Reviews(60_000, undefined, path.join(base, "store"));
    await edit("pinned\n");
    const pinned = await r.summary(s());
    expect(r.hold("phone", [pinned.id])).toEqual([]);
    expect(r.hold("mac", [pinned.id, "unknown"])).toEqual(["unknown"]);
    for (let i = 0; i < 5; i++) {
      later(40_000);
      await edit(`live ${i}\n`);
      await r.summary(s());
      r.hold("phone", [pinned.id]);
    }
    expect((await r.body(s(), pinned.id, pinned.files[0]!.bodyKey)).diff).toContain("+pinned");
    r.hold("phone", []);
    r.hold("mac", []);
    later(61_000);
    await r.collect();
    await expect(r.body(s(), pinned.id, pinned.files[0]!.bodyKey)).rejects.toThrow("Review expired");
    // Letting go starts a sweep of its own, which may still be deleting the files.
    await vi.waitFor(() => expect(r.storage()).toMatchObject({ leases: 0, held: 0, leasedBytes: 0 }));
  });

  it("gives a background page longer, but never ahead of a page in view", async () => {
    const r = new Reviews(60_000, 41 * 1024 ** 2, path.join(base, "store"));
    await fs.writeFile(path.join(linked, "big"), randomBytes(2 * 1024 ** 2));
    const first = await r.summary(s());
    r.hold("phone", [first.id], true);
    later(120_000);
    await r.collect();
    expect(r.storage().leases).toBe(1);
    // No room for another capture: the parked one gives way instead of refusing the visible reader.
    await edit("in view\n");
    await fs.rm(path.join(linked, "big"));
    const second = await r.summary(s());
    expect(second.changedCount).toBe(1);
    expect(r.hold("phone", [first.id])).toEqual([first.id]);
  });

  it("releases replaced captures quickly when nobody shows them", async () => {
    const r = new Reviews(60_000, undefined, path.join(base, "store"));
    for (let i = 0; i < 4; i++) { await edit(`v${i}\n`); await r.summary(s()); }
    expect(r.storage().leases).toBe(4);
    later(11_000);
    await r.collect();
    expect(r.storage().leases).toBe(1);
  });
});
