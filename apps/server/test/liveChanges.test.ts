import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangeHistory } from "../src/changeHistory.js";
import { CheckoutWatches, type WatchOptions } from "../src/checkoutWatch.js";
import { HubDatabase } from "../src/db.js";
import { LiveChanges } from "../src/liveChanges.js";
import { Reviews, type Selection } from "../src/uncommitted.js";

/** Live review (ADR 0058, slice 4): one watch per visible folder, and captures only when needed. */
const identity = ["-c", "user.name=QA", "-c", "user.email=qa@example.invalid"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", [...identity, ...args], { cwd, encoding: "utf8" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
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

const watches = (opts: WatchOptions = {}) => {
  const w = new CheckoutWatches({ quietMs: 20, gapMs: 60, lingerMs: 300, auditMs: 60_000, pollMs: 80, canaryRoot: base, ...opts });
  open.push(w);
  return w;
};
/** Follow a folder and count what it reports once things are quiet. */
const follow = async (w: CheckoutWatches, cwd: string) => {
  const watch = (await w.get(cwd))!;
  let told = 0;
  const stop = watch.subscribe(() => { told++; });
  await sleep(200);
  return { watch, stop, during: async (work: () => unknown) => { const from = told; await work(); await sleep(350); return told - from; } };
};

describe("the checkout watch", () => {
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
  });

  it("still reports a tracked file inside an ignored folder, and a change of what is ignored", async () => {
    await fs.mkdir(path.join(linked, "dist"));
    await fs.writeFile(path.join(linked, "dist/kept.js"), "x\n");
    git(linked, "add", "-f", "dist/kept.js");
    const { during } = await follow(watches(), linked);
    expect(await during(() => fs.writeFile(path.join(linked, "dist/other.js"), "x"))).toBe(0);
    expect(await during(() => fs.writeFile(path.join(linked, "dist/kept.js"), "y\n"))).toBeGreaterThan(0);
    expect(await during(() => fs.writeFile(path.join(linked, ".gitignore"), "*.log\n"))).toBeGreaterThan(0);
    expect(await during(() => fs.writeFile(path.join(linked, "dist/other.js"), "z"))).toBeGreaterThan(0);
  });

  it("is shared by every reader of a folder and stops when nobody looks", async () => {
    const w = watches();
    const a = await follow(w, linked);
    const b = await follow(w, path.join(linked, "src", ".."));
    expect(a.watch).toBe(b.watch);
    expect(w.stats()).toEqual({ open: 1, watching: 1, readers: 2 });
    a.stop();
    b.stop();
    await sleep(100);
    // A quick return finds it still running.
    const again = (await w.get(linked))!;
    expect(again).toBe(a.watch);
    await sleep(500);
    expect(w.stats()).toEqual({ open: 0, watching: 0, readers: 0 });
    expect(nodeFs.readdirSync(base).filter((n) => n.startsWith("luka-watch-"))).toEqual([]);
    expect((await w.get(linked))!.mark()).not.toBe(a.watch.mark());
  });

  it("marks other folders as changed when the shared event stream restarts", async () => {
    const w = watches();
    const { during } = await follow(w, linked);
    expect(await during(() => w.get(root))).toBeGreaterThan(0);
  });

  it("polls at a bounded rate when watching fails, and never claims to be current", async () => {
    const w = watches({ watch: (() => { throw Object.assign(new Error("no space"), { code: "ENOSPC" }); }) as never });
    const { watch, during, stop } = await follow(w, linked);
    expect(watch.mode).toBe("polling");
    expect(watch.mark()).toBeNull();
    const told = await during(() => undefined);
    expect(told).toBeGreaterThan(1);
    expect(told).toBeLessThan(8);
    stop();
    await sleep(400);
    expect(w.stats().open).toBe(0);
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

  it("coalesces a steady writer instead of postponing it", async () => {
    const { during } = await follow(watches({ gapMs: 150 }), linked);
    const told = await during(async () => {
      for (let i = 0; i < 60; i++) { await fs.writeFile(path.join(linked, "src/a.ts"), `${i}\n`); await sleep(10); }
    });
    expect(told).toBeGreaterThan(2);
    expect(told).toBeLessThan(9);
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
    // The hub's own linger. With the 300 ms of the other tests a busy Mac closes the watch between two reads.
    const { live, get, history, s } = setup({ lingerMs: 15_000 });
    const [a, b] = await Promise.all([get(), get()]);
    expect(b.publication.revision).toBe(a.publication.revision);
    for (let i = 0; i < 5; i++) expect((await get()).mark).toBe(a.mark);
    expect(live.counts.captured).toBe(1);
    await fs.writeFile(path.join(linked, "src/a.ts"), "changed\n");
    await sleep(200);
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
    const capture = reviews.capture.bind(reviews);
    vi.spyOn(reviews, "capture").mockImplementation(async (...args) => {
      most = Math.max(most, ++running);
      total++;
      try { return await capture(...args); } finally { running--; }
    });
    const main: Selection = { ...s, threadId: null, branch: null, cwd: root };
    const waits = [];
    for (let i = 0; i < 12; i++) {
      await w.touch(linked);
      waits.push(get());
      await sleep(5);
    }
    await Promise.all(waits);
    expect(most).toBe(1);
    expect(total).toBeLessThanOrEqual(3);
    // Another thread in the same folder waits too. Another folder does not.
    await w.touch(linked);
    await Promise.all([get(), live.publish({ ...s, threadId: null }, { legacy: false })]);
    expect(most).toBe(1);
    await Promise.all([get(true), live.publish(main, { legacy: false }, true)]);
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
