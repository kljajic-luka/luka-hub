import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChangeHistory, ARCHIVE_RETENTION_MS } from "../src/changeHistory.js";
import { HubDatabase } from "../src/db.js";
import { Reviews, type Selection } from "../src/uncommitted.js";
import { WriterQueue } from "../src/writers.js";

const MiB = 1024 ** 2;
let base: string, root: string, store: string;
let db: HubDatabase, reviews: Reviews, history: ChangeHistory;
let s: Selection;
let clock: number;
const git = (cwd: string, ...args: string[]) => execFileSync("git",
  ["-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "--no-optional-locks", ...args], { cwd, encoding: "utf8" });
const put = (name: string, text: string) => fs.writeFile(path.join(s.cwd, name), text);
const commit = (...names: string[]) => { git(s.cwd, "add", "--", ...names); git(s.cwd, "commit", "-qm", "work"); };
const look = (opts: { branch?: string; legacy?: boolean; unavailable?: string } = {}) => history.publish(s, { legacy: false, ...opts });
const names = (v?: { files: { path: string }[] } | null) => v?.files.map(f => f.path) ?? null;
async function turn(id: string, work: () => unknown, status: "completed" | "cancelled" | "error" = "completed", legacy = false) {
  await history.begin(s, id, legacy);
  await work();
  return history.finish(s, id, status);
}
function open(budget?: number) {
  const r = new Reviews(60_000, 256 * MiB, store, budget, ChangeHistory.pins(db.changeHistory));
  return [r, new ChangeHistory({ store: db.changeHistory, reviews: r, now: () => clock++ })] as const;
}
async function restart(budget?: number) {
  await reviews.close();
  [reviews, history] = open(budget);
  await history.recover();
}
const thread = (title = "One") => db.createThread({ workspaceId: "repo", title, activeAgent: "claude", mode: "edit" });

beforeEach(async () => {
  clock = Date.now();
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "history-test-")));
  root = path.join(base, "repo");
  store = path.join(base, "hub", "changes");
  await fs.mkdir(root, { recursive: true });
  db = new HubDatabase(":memory:");
  db.upsertWorkspace({ id: "repo", name: "Repo", path: root, kind: "repo" });
  git(root, "init", "-qb", "main");
  for (const n of ["a", "b", "c", "d", "e"]) await fs.writeFile(path.join(root, n), `${n}\n`);
  git(root, "add", ".");
  git(root, "commit", "-qm", "seed");
  git(root, "worktree", "add", "-qb", "topic", path.join(base, "linked"));
  s = { workspaceId: "repo", threadId: thread().id, root, cwd: path.join(base, "linked"), branch: "topic" };
  [reviews, history] = open();
});
afterEach(async () => {
  await reviews.close();
  db.close();
  await fs.rm(base, { recursive: true, force: true });
});

describe("the four comparisons", () => {
  it("keeps five thread changes through commits and shows none after a full revert", async () => {
    await turn("r1", async () => {
      for (const n of ["a", "b", "c"]) await put(n, `${n} edited\n`);
      commit("a", "b", "c");
      for (const n of ["d", "e"]) await put(n, `${n} edited\n`);
    });
    let p = await look({ branch: "main" });
    expect(names(p.thread!.view)).toEqual(["a", "b", "c", "d", "e"]);
    expect(p.uncommitted!.files.map(f => f.path)).toEqual(["d", "e"]);
    expect(names(p.branch!.view)).toEqual(["a", "b", "c"]);
    expect(names(p.last!.view)).toEqual(["a", "b", "c", "d", "e"]);
    expect([p.thread!.view!.totalAdditions, p.thread!.view!.totalDeletions]).toEqual([5, 5]);
    const row = p.thread!.view!.files[0];
    expect((await reviews.body(s, p.thread!.view!.id, row.bodyKey)).diff).toContain("+a edited");
    commit("d", "e");
    p = await look({ branch: "main" });
    expect(p.thread!.state).toBe("ready");
    expect(names(p.thread!.view)).toHaveLength(5);
    expect(p.uncommitted!.files).toEqual([]);
    expect(names(p.branch!.view)).toHaveLength(5);
    git(s.cwd, "revert", "--no-edit", "HEAD", "HEAD~1");
    p = await look({ branch: "main" });
    expect(p.thread).toMatchObject({ state: "ready", view: { files: [], totalAdditions: 0 } });
    expect(names(p.last!.view)).toHaveLength(5);
  });

  it("measures a dirty start from the files, not from HEAD, and includes manual edits between turns", async () => {
    await put("a", "mine before\n");
    await put("scratch", "untracked before\n");
    const first = await turn("r1", async () => { await put("a", "mine before\nthen the run\n"); });
    expect(first.files).toEqual([expect.objectContaining({ path: "a", additions: 1, deletions: 0 })]);
    let p = await look();
    expect(p.thread!.view!.files).toMatchObject([{ path: "a", additions: 1, deletions: 0 }]);
    expect(p.uncommitted!.files.map(f => f.path)).toEqual(["a", "scratch"]);
    // A shell edit after the turn belongs to the thread, not to the finished turn.
    await put("b", "by hand\n");
    await fs.unlink(path.join(s.cwd, "scratch"));
    p = await look();
    expect(names(p.thread!.view)).toEqual(["a", "b", "scratch"]);
    expect(names(p.last!.view)).toEqual(["a"]);
    // The next turn starts after that edit.
    const second = await turn("r2", () => put("c", "second\n"));
    expect(second.files!.map(f => f.path)).toEqual(["c"]);
    expect(names((await look()).thread!.view)).toEqual(["a", "b", "c", "scratch"]);
  });

  it("freezes cancelled and failed turns at their real end and keeps an empty turn empty", async () => {
    const stopped = await turn("r1", () => put("a", "half\n"), "cancelled");
    expect(stopped).toMatchObject({ review: { status: "cancelled" }, files: [{ path: "a" }] });
    await put("a", "later\n");
    expect((await look()).last).toMatchObject({ runId: "r1", status: "cancelled", view: { files: [{ path: "a" }] } });
    expect((await turn("r2", () => undefined, "error")).files).toEqual([]);
    expect((await look()).last).toMatchObject({ runId: "r2", status: "error", view: { files: [] } });
  });

  it("hides the content of protected and ignored files that were committed", async () => {
    await turn("r1", async () => {
      await put(".env.example", "TOKEN=abc\n");
      await put("a", "a edited\n");
      git(s.cwd, "add", "-f", ".");
      git(s.cwd, "commit", "-qm", "both");
    });
    const p = await look();
    expect(p.thread!.view!.files.map(f => [f.path, f.label, f.additions])).toEqual([[".env.example", "Protected", 0], ["a", null, 1]]);
    await expect(reviews.body(s, p.thread!.view!.id, p.thread!.view!.files[0].bodyKey)).rejects.toThrow(/never shown/);
    for (const name of await fs.readdir(store, { recursive: true })) {
      if (!/objects\/..\/./.test(name)) continue;
      expect(inflateSync(await fs.readFile(path.join(store, name))).toString("latin1")).not.toContain("TOKEN=abc");
    }
  });

  it("keeps every boundary when a protected file is changed, and claims only what metadata proves", async () => {
    const rows = (v?: { files: { path: string; status: string; label?: string | null; uncertain?: boolean }[] } | null) =>
      v!.files.map(f => [f.path, f.status, f.label ?? null, ...(f.uncertain ? ["uncertain"] : [])]);
    await put(".env.example", "SECRET=one\n");
    commit(".env.example");
    await put(".env.local", "SECRET local\n");
    await fs.chmod(path.join(s.cwd, ".env.local"), 0o000);
    await put(".env.example", "SECRET=two\n");
    // Untouched by the turn, so not in it, and the turn has a start and an end.
    const first = await turn("r1", () => put("a", "a edited\n"));
    expect(first.review.reason).toBeUndefined();
    expect(first.files).toEqual([expect.objectContaining({ path: "a" })]);
    let p = await look({ branch: "main" });
    expect([p.thread!.state, p.last!.state, p.branch!.state]).toEqual(["ready", "ready", "ready"]);
    expect(rows(p.thread!.view)).toEqual([["a", "M", null]]);
    expect(rows(p.uncommitted)).toEqual([[".env.example", "M", "Protected"], [".env.local", "A", "Protected"], ["a", "M", null]]);
    expect(rows(p.branch!.view)).toEqual([[".env.example", "A", "Protected"]]);
    // Recording the same file in a commit is not a change to it either.
    commit(".env.example");
    expect(rows((await look()).thread!.view)).toEqual([["a", "M", null]]);
    // Rewritten with the same size: nobody can tell. With another size, or gone: proven.
    const second = await turn("r2", async () => {
      await put(".env.example", "SECRET=six\n");
      await fs.rm(path.join(s.cwd, ".env.local"), { force: true });
    });
    expect(second.files).toEqual([
      expect.objectContaining({ path: ".env.example", status: "M", label: "Protected", additions: 0, deletions: 0 }),
      expect.objectContaining({ path: ".env.local", status: "D", label: "Protected" })
    ]);
    p = await look();
    // This turn started from a commit Git says it now differs from. The thread started from an unread file.
    expect(rows(p.last!.view)).toEqual([[".env.example", "M", "Protected"], [".env.local", "D", "Protected"]]);
    expect(rows(p.thread!.view)).toEqual([[".env.example", "M", "Protected", "uncertain"], [".env.local", "D", "Protected"], ["a", "M", null]]);
    await put(".env.example", "SECRET=three\n");
    expect(rows((await look()).thread!.view)[0]).toEqual([".env.example", "M", "Protected"]);
    for (const side of ["thread", "last"] as const) {
      const view = p[side]!.view!;
      await expect(reviews.body(s, view.id, view.files[0].bodyKey)).rejects.toThrow(/never shown/);
    }
    for (const name of await fs.readdir(store, { recursive: true })) {
      if (!/objects\/..\/./.test(name)) continue;
      expect(inflateSync(await fs.readFile(path.join(store, name))).toString("latin1")).not.toContain("SECRET");
    }
    expect(JSON.stringify(p)).not.toContain("SECRET");
  }, 20000);

  it("keeps every boundary when a file is too large, also in commits", async () => {
    const big = (c: string) => c.repeat(10 * MiB + 1);
    await put("big", big("x"));
    await turn("r1", () => put("a", "a edited\n"));
    let p = await look();
    expect(p.thread!.view!.files.map(f => f.path)).toEqual(["a"]);
    await turn("r2", async () => { await put("big", big("y")); await put("big2", big("z")); commit("big", "big2"); });
    p = await look({ branch: "main" });
    const brief = (v?: { files: { path: string; status: string; label: string | null }[] } | null) => v!.files.map(f => [f.path, f.status, f.label]);
    expect(brief(p.last!.view)).toEqual([["big", "M", "Too large"], ["big2", "A", "Too large"]]);
    expect(brief(p.thread!.view)).toEqual([["a", "M", null], ["big", "M", "Too large"], ["big2", "A", "Too large"]]);
    expect(brief(p.branch!.view)).toEqual([["big", "A", "Too large"], ["big2", "A", "Too large"]]);
    expect(p.thread!.view!.totalAdditions).toBe(1);
    await put("big", "small again\n");
    p = await look();
    expect(brief(p.thread!.view)[1]).toEqual(["big", "M", "Too large"]);
    expect(brief(p.uncommitted)).toEqual([["a", "M", null], ["big", "M", "Too large"]]);
  }, 20000);

  it("fits what it can of a large committed comparison, in path order", async () => {
    await turn("r1", async () => {
      for (const n of ["a", "b", "c", "d"]) { await put(n, n.repeat(9 * MiB)); commit(n); }
      await put("e", "e edited\n");
    });
    const p = await look({ branch: "main" });
    expect(p.last!.view!.files.map(f => [f.path, f.label])).toEqual([["a", null], ["b", null], ["c", null], ["d", "Too large"], ["e", null]]);
    // Only new copies count. The end of the turn already holds the first three, so now the fourth fits too.
    expect(p.thread!.view!.files.map(f => f.label)).toEqual([null, null, null, null, null]);
  }, 20000);

  it("never writes to the user's index, refs, objects or files", async () => {
    await put("a", "dirty\n");
    git(s.cwd, "add", "a");
    const state = async () => [git(s.cwd, "show-ref", "--head"), await fs.readFile(git(s.cwd, "rev-parse", "--git-path", "index").trim()),
      (await fs.readdir(path.join(root, ".git/objects"), { recursive: true })).sort(), await fs.readFile(path.join(s.cwd, "a"))];
    const before = await state();
    await turn("r1", () => undefined);
    await look({ branch: "main" });
    expect(await state()).toEqual(before);
  });
});

describe("syncing the base before editing", () => {
  const upstream = () => {
    git(s.cwd, "branch", "-m", "named-after-start");
    git(root, "commit", "-qm", "incoming", "--allow-empty");
    git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  };

  it("keeps This thread live across a fast-forward, a local commit and a restart", async () => {
    await history.begin(s, "r1", false);
    expect(names((await look()).thread!.view)).toEqual([]);
    await fs.writeFile(path.join(root, "a"), "from main\n");
    await fs.writeFile(path.join(root, "incoming"), "other work\n".repeat(4400));
    git(root, "add", ".");
    upstream();
    git(s.cwd, "merge", "--ff-only", "origin/main");
    expect((await look()).thread).toMatchObject({ state: "ready", view: { files: [] } });
    await put("a", "from main\nmy addition\n");
    const live = (await look()).thread!;
    expect(names(live.view)).toEqual(["a"]);
    expect(live.view).toMatchObject({ totalAdditions: 1, totalDeletions: 0 });
    expect((await reviews.body(s, live.view!.id, live.view!.files[0].bodyKey)).diff).toContain("+my addition");
    commit("a");
    await put("new", "untracked\n");
    expect(names((await look()).thread!.view)).toEqual(["a", "new"]);
    const done = await history.finish(s, "r1", "completed");
    expect(done.files?.map(f => f.path)).toEqual(["a", "new"]);
    await restart();
    const p = await look();
    expect(p.thread).toMatchObject({ state: "ready", view: { totalAdditions: 2, totalDeletions: 0 } });
    expect(p.last).toMatchObject({ state: "ready", view: { totalAdditions: 2, totalDeletions: 0 } });
    expect(names(p.uncommitted)).toEqual(["new"]);
  });

  it("keeps a dirty start separate from an incoming fast-forward", async () => {
    await put("a", "pre-existing\n");
    await history.begin(s, "r1", false);
    upstream();
    git(s.cwd, "merge", "--ff-only", "origin/main");
    await put("b", "live edit\n");
    const p = await look();
    expect(p.thread).toMatchObject({ state: "moved", view: null });
    expect(names(p.thread?.preview)).toEqual(["b"]);
  });
});

describe("identity and movement", () => {
  beforeEach(() => turn("r1", () => put("a", "a edited\n")));

  it("follows amended commits and branch renames", async () => {
    commit("a");
    await put("b", "b edited\n");
    git(s.cwd, "add", "b");
    git(s.cwd, "commit", "-q", "--amend", "-m", "both");
    git(s.cwd, "branch", "-m", "renamed");
    const p = await look();
    expect(p.thread!.state).toBe("ready");
    expect(names(p.thread!.view)).toEqual(["a", "b"]);
    expect(p.uncommitted).toMatchObject({ branch: "renamed", files: [] });
    git(s.cwd, "checkout", "-qb", "another");
    expect((await look()).thread!.state).toBe("ready");
  });

  it.each([["merge", "--no-edit", "main"], ["rebase", "main"], ["reset", "--hard", "main"]])("holds the last trusted revision across %s", async (...args) => {
    commit("a");
    expect((await look()).thread!.state).toBe("ready");
    await fs.writeFile(path.join(root, "upstream"), "theirs\n");
    git(root, "add", "upstream");
    git(root, "commit", "-qm", "upstream");
    git(s.cwd, ...args);
    let p = await look();
    expect(p.thread).toMatchObject({ state: "moved", view: { files: [{ path: "a" }] } });
    expect(names(p.thread!.preview)).toContain("upstream");
    // A normal commit on top does not launder the movement, and neither does a restart.
    await put("c", "c edited\n");
    commit("c");
    await restart();
    p = await look();
    expect(p.thread).toMatchObject({ state: "moved", view: { files: [{ path: "a" }] } });
    expect(p.uncommitted!.files).toEqual([]);
    // Going back to a commit this thread made is not uncertain.
    git(s.cwd, "reset", "-q", "--hard", "ORIG_HEAD");
    await history.track(s, s.threadId!);
    p = await look();
    expect(p.thread).toMatchObject({ state: "ready", view: { files: [] } });
    await put("d", "after\n");
    expect(names((await look()).thread!.view)).toEqual(["d"]);
  });

  it("detects a replaced worktree and never compares across it silently", async () => {
    expect((await look()).thread!.state).toBe("ready");
    git(root, "worktree", "remove", "--force", s.cwd);
    let p = await look({ unavailable: "Checkout unavailable." });
    expect(p).toMatchObject({ uncommitted: null, error: "Checkout unavailable.", thread: { state: "stale", view: { files: [{ path: "a" }] } }, last: { state: "ready" } });
    git(root, "worktree", "add", "-q", s.cwd, "topic");
    p = await look();
    expect(p).toMatchObject({ uncommitted: null, thread: { state: "replaced", view: { files: [{ path: "a" }] } } });
    // A new turn there is real work, so its own interval and Uncommitted are exact again.
    await turn("r2", () => put("b", "b edited\n"));
    p = await look();
    expect(p.uncommitted!.files.map(f => f.path)).toEqual(["b"]);
    expect(names(p.last!.view)).toEqual(["b"]);
    expect(p.thread).toMatchObject({ state: "replaced", view: { files: [{ path: "a" }] } });
  });

  it("keeps saved changes without comparing them to the main folder once the worktree is gone", async () => {
    await look();
    s = { ...s, cwd: root, branch: null };
    const p = await look({ branch: "main" });
    expect(p.thread).toMatchObject({ state: "stale", view: { files: [{ path: "a" }] } });
    expect(p.thread!.preview).toBeUndefined();
    expect(p.uncommitted).toMatchObject({ isWorktree: false, branch: "main", files: [] });
    expect(p.branch!.state).toBe("unavailable");
  });
});

describe("legacy threads and failed boundaries", () => {
  it("says a legacy start is unknown until Track from now", async () => {
    expect((await look({ legacy: true })).thread).toMatchObject({ state: "legacy", view: null });
    await turn("r1", () => put("a", "a edited\n"), "completed", true);
    let p = await look();
    expect(p.thread).toMatchObject({ state: "legacy", view: null });
    expect(names(p.last!.view)).toEqual(["a"]);
    await history.track(s, s.threadId!);
    await put("b", "b edited\n");
    p = await look();
    expect(names(p.thread!.view)).toEqual(["b"]);
    expect(names(p.last!.view)).toEqual(["a"]);
  });

  it("starts with the next turn when Track from now has no folder yet", async () => {
    await history.track(null, s.threadId!);
    expect((await look()).thread!.state).toBe("armed");
    await turn("r1", () => put("a", "a edited\n"), "completed", true);
    expect(names((await look()).thread!.view)).toEqual(["a"]);
  });

  it("reports an uncapturable start and never backdates one later", async () => {
    await fs.symlink(path.join(root, "a"), path.join(s.cwd, "link"));
    const result = await turn("r1", () => put("a", "a edited\n"));
    expect(result.files).toBeUndefined();
    expect(result.review.reason).toBeTruthy();
    await fs.unlink(path.join(s.cwd, "link"));
    await turn("r2", () => put("b", "b edited\n"));
    const p = await look();
    expect(p.thread).toMatchObject({ state: "failed", view: null });
    expect(names(p.last!.view)).toEqual(["b"]);
  }, 20000);
});

describe("restart, retention and pressure", () => {
  const folders = async () => (await fs.readdir(store)).sort();

  it("survives a restart, drops an unfinished turn and keeps the last completed one", async () => {
    await turn("r1", () => put("a", "a edited\n"));
    await look();
    await history.begin(s, "r2", false);
    await put("b", "b edited\n");
    await fs.mkdir(path.join(store, `luka-review-${process.getuid!()}-999999-abcdef`));
    await restart();
    const p = await look();
    expect(names(p.thread!.view)).toEqual(["a", "b"]);
    expect(p.last).toMatchObject({ state: "ready", runId: "r1", interrupted: true, view: { files: [{ path: "a" }] } });
    expect((await folders()).some(f => f.includes("999999"))).toBe(false);
    expect((await history.finish(s, "r2", "completed")).review.reason).toMatch(/not captured/);
  });

  it("calls a damaged or missing saved start unavailable instead of inventing one", async () => {
    await turn("r1", () => put("a", "a edited\n"));
    const { start } = db.changeHistory.get(s.threadId!)!;
    await fs.writeFile(path.join(start!.dir, "manifest"), "broken");
    expect((await look()).thread).toMatchObject({ state: "stale", reason: expect.stringMatching(/no longer readable/) });
    await fs.rm(start!.dir, { recursive: true });
    await restart();
    expect((await look()).thread).toMatchObject({ state: "failed", view: null });
  });

  it("holds at most four captures per thread and collects the rest", async () => {
    for (let i = 0; i < 5; i++) {
      await turn(`r${i}`, () => put("a", `edit ${i}\n`));
      await look();
    }
    await reviews.collect(Infinity);
    expect((await folders()).length).toBeLessThanOrEqual(3);
    await history.begin(s, "r9", false);
    expect((await folders()).length).toBeLessThanOrEqual(4);
  }, 20000);

  it("keeps reading saved changes after the user's repository rewrote and pruned them", async () => {
    await turn("r1", async () => { await put("a", "a edited\n"); commit("a"); });
    await look();
    git(s.cwd, "checkout", "-q", "--orphan", "empty");
    git(s.cwd, "rm", "-rqf", ".");
    git(s.cwd, "commit", "-q", "--allow-empty", "-m", "rewritten");
    git(s.cwd, "branch", "-D", "topic");
    git(root, "reflog", "expire", "--expire=now", "--all");
    git(root, "gc", "-q", "--prune=now");
    const blob = execFileSync("git", ["hash-object", "--stdin"], { input: "a edited\n", encoding: "utf8" }).trim();
    expect(() => git(root, "cat-file", "-e", blob)).toThrow();
    const p = await look();
    expect(p.thread).toMatchObject({ state: "moved", view: { files: [{ path: "a" }] } });
    expect((await reviews.body(s, p.thread!.view!.id, p.thread!.view!.files[0].bodyKey)).diff).toContain("+a edited");
  });

  it("expires archived copies after seven days and keeps them before that", async () => {
    await turn("r1", () => put("a", "a edited\n"));
    await look();
    db.setThreadArchived(s.threadId!, true);
    await history.sweep();
    expect(reviews.storage().pinned).toBeGreaterThan(0);
    clock = Date.now() + ARCHIVE_RETENTION_MS + 1;
    await history.sweep();
    await reviews.collect(Infinity);
    expect(await folders()).toEqual([]);
    const p = await look();
    expect(p.thread!.state).toBe("expired");
    expect(p.last).toMatchObject({ state: "unavailable", runId: "r1", reason: expect.stringMatching(/seven days/) });
  });

  it("releases a deleted thread at once, except for a review that is still open", async () => {
    await turn("r1", () => put("a", "a edited\n"));
    const p = await look();
    const state = db.changeHistory.get(s.threadId!);
    db.deleteThread(s.threadId!);
    await history.forget(s.threadId!, state);
    expect(reviews.storage()).toMatchObject({ pinned: 0, pinnedBytes: 0 });
    expect((await reviews.body(s, p.thread!.view!.id, p.thread!.view!.files[0].bodyKey)).diff).toContain("+a edited");
    await reviews.collect(Infinity);
    expect(await folders()).toEqual([]);
    expect(reviews.storage().leasedBytes).toBe(0);
  });

  it("drops a capture whose thread was deleted while it ran", async () => {
    await history.begin(s, "r1", false);
    db.deleteThread(s.threadId!);
    await history.finish(s, "r1", "completed");
    await restart();
    expect(await folders()).toEqual([]);
  });

  it("refuses new boundaries when full, never evicts protected ones and recovers with room", async () => {
    await turn("r1", () => put("a", "a edited\n"));
    await look();
    await restart(64 * MiB);
    const full = await turn("r2", () => put("b", "b edited\n"));
    expect(full.review.reason).toMatch(/full/);
    const p = await look();
    expect(names(p.thread!.view)).toEqual(["a", "b"]);
    expect(p.last).toMatchObject({ state: "unavailable", runId: "r2", reason: expect.stringMatching(/full/) });
    await restart();
    await turn("r3", () => put("c", "c edited\n"));
    expect((await look()).last!.state).toBe("ready");
  });

  it("isolates two threads and their saved bodies", async () => {
    await turn("r1", () => put("a", "a edited\n"));
    const p = await look();
    const other = { ...s, threadId: thread("Two").id };
    const key = p.last!.view!.files[0].bodyKey;
    await expect(reviews.body(other, p.last!.view!.id, key)).rejects.toThrow(/expired/i);
    expect((await history.publish(other, { legacy: false })).thread).toMatchObject({ state: "none" });
    expect((await fs.stat(store)).mode & 0o777).toBe(0o700);
  });
});

describe("one writer per checkout", () => {
  it("queues the same folder in order, whatever path names it, and lets others run", async () => {
    const queue = new WriterQueue();
    const link = path.join(base, "alias");
    await fs.symlink(s.cwd, link);
    const log: string[] = [];
    const first = await queue.acquire(s.cwd, { label: "First" });
    const second = queue.acquire(link, { label: "Second" }, { onWait: h => log.push(`behind ${h.label}`) }).then(r => { log.push("second"); return r; });
    await new Promise(r => setTimeout(r, 20));
    const third = queue.acquire(s.cwd, { label: "Third" }).then(r => { log.push("third"); return r; });
    (await queue.acquire(root, { label: "Elsewhere" }))();
    await new Promise(r => setTimeout(r, 20));
    expect(log).toEqual(["behind First"]);
    await expect(queue.now(s.cwd, { label: "Click" }, async () => 1)).rejects.toThrow("First is editing this folder");
    first();
    first();
    (await second)();
    (await third)();
    expect(log).toEqual(["behind First", "second", "third"]);
    expect(await queue.holder(s.cwd)).toBeNull();
  });

  it("leaves the queue when cancelled and releases when the work throws", async () => {
    const queue = new WriterQueue();
    const release = await queue.acquire(s.cwd, { label: "First" });
    const stop = new AbortController();
    const waiting = queue.acquire(s.cwd, { label: "Second" }, { signal: stop.signal });
    await new Promise(r => setTimeout(r, 20));
    stop.abort(new Error("Stopped"));
    await expect(waiting).rejects.toThrow("Stopped");
    release();
    await expect(queue.run(s.cwd, { label: "Broken" }, async () => { throw new Error("no"); })).rejects.toThrow("no");
    let late: Promise<unknown> | undefined;
    await queue.run(s.cwd, { label: "Outer" }, () => queue.run(s.cwd, { label: "Inner" }, async () => {
      late = new Promise(r => setTimeout(r, 30)).then(() => queue.now(s.cwd, { label: "Late" }, async () => 1));
      late.catch(() => undefined);
    }));
    const next = await queue.acquire(s.cwd, { label: "Next" });
    await expect(late).rejects.toThrow("Next is editing");
    next();
  });
});
