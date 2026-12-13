import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Reviews, type Row, type Selection } from "../src/uncommitted.js";

let s: Selection;
let reviews: Reviews;
const git = (...args: string[]) => execFileSync("git", ["--no-optional-locks", ...args], { cwd: s.cwd, encoding: "utf8" });
const original = Array.from({ length: 40 }, (_, i) => `line ${i}\n`).join("");
const edit = original.replace("line 2\n", "edit 2\n");
const write = (text: string, name = "notes") => fs.writeFile(path.join(s.cwd, name), text);
const read = () => fs.readFile(path.join(s.cwd, "notes"), "utf8");
const allow = () => {};
beforeEach(async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "review-test-")));
  s = { root, cwd: root, branch: null, workspaceId: "one", threadId: "a" };
  reviews = new Reviews();
  git("init", "-qb", "main");
  await write(original);
  await write("ignored\n", ".gitignore");
  git("add", ".");
  git("-c", "user.name=QA", "-c", "user.email=test@example.invalid", "commit", "-qm", "seed");
  git("worktree", "add", "-qb", "topic", "linked");
  s = { ...s, cwd: path.join(root, "linked"), branch: "topic" };
});
afterEach(async () => {
  await reviews.collect(Infinity);
  await fs.rm(s.root, { recursive: true, force: true });
});

it("retains exact old bodies independent of live content, without changing Git or files", async () => {
  await write(edit);
  await write("line\n".repeat(15), "new file");
  await write("secret", "ignored");
  await write("", "empty");
  await write("\0binary", "binary");
  const state = async () => [
    git("show-ref", "--head"), await fs.readFile(git("rev-parse", "--git-path", "index").trim()),
    await fs.readdir(path.join(s.root, ".git/objects"), { recursive: true }),
    await Promise.all((await fs.readdir(s.cwd)).map(name => fs.readFile(path.join(s.cwd, name))))
  ];
  const before = await state();
  const a = await reviews.summary(s);
  expect(a.files.map(r => [r.path, r.label])).toEqual([["binary", "Binary"], ["empty", "Empty file"], ["new file", null], ["notes", null]]);
  expect([a.totalAdditions, a.totalDeletions]).toEqual([16, 1]);
  for (const row of a.files) {
    const { diff } = await reviews.body(s, a.id, row.bodyKey);
    expect(diff.slice(diff.indexOf("@@ ")).split("\n").filter(l => l.startsWith("+"))).toHaveLength(row.additions);
  }
  expect(await state()).toEqual(before);
  await write(edit.replace("edit", "same"));
  const b = await reviews.summary(s);
  const key = a.files.at(-1)!.bodyKey;
  expect(b.id).not.toBe(a.id);
  expect((await reviews.body(s, a.id, key)).diff).toContain("+edit 2");
  await expect(reviews.body(s, b.id, key)).rejects.toThrow();
  await expect(reviews.body({ ...s, threadId: "b" }, a.id, key)).rejects.toThrow();
  await reviews.collect(Infinity);
  await expect(reviews.body(s, a.id, key)).rejects.toThrow(/expired/);
});

it("keeps both staging sides for canceled work and index-only adds", async () => {
  await write(edit);
  await write("new\n", "only");
  git("add", ".");
  await write(original);
  await fs.unlink(path.join(s.cwd, "only"));
  const a = await reviews.summary(s);
  expect(a.files).toEqual([]);
  expect(a.staged.map(r => r.status)).toEqual(["M", "A"]);
  expect(a.work.map(r => r.status)).toEqual(["M", "D"]);
  for (const row of [...a.staged, ...a.work]) expect((await reviews.body(s, a.id, row.bodyKey)).diff).toContain("@@");
});

it("guards exact mixed hunks, same-header edits, index-only restaging, Revert and single-use Undo", async () => {
  await write(edit);
  git("add", "notes");
  const mixed = edit.replace("line 30", "changed");
  await write(mixed);
  async function input(action: "stage" | "unstage" | "revert") {
    const a = await reviews.summary(s);
    const row = (action === "unstage" ? a.staged : a.staged.length ? a.work : a.files)[0];
    const { diff } = await reviews.body(s, a.id, row.bodyKey);
    return { action, filePath: "notes", id: a.id, key: row.bodyKey, hunkHeader: diff.match(/^@@ .*/m)![0], hunkIndex: 0 };
  }
  const stale = await input("stage");
  await write(mixed.replace("changed", "another"));
  await expect(reviews.apply(s, stale, allow)).rejects.toThrow();
  await write(mixed);
  const unstage = await input("unstage");
  git("add", "notes");
  await expect(reviews.apply(s, unstage, allow)).rejects.toThrow();
  await reviews.apply(s, await input("unstage"), allow);
  expect(git("show", ":notes")).toBe(original.replace("line 30", "changed"));
  await reviews.apply(s, await input("stage"), allow);
  expect(git("show", ":notes")).toBe(mixed);
  await write(edit);
  const undo = await reviews.apply(s, await input("revert"), allow);
  expect(await read()).toBe(mixed);
  await reviews.undo(s, undo.token!, allow);
  expect(await read()).toBe(edit);
  await expect(reviews.undo(s, undo.token!, allow)).rejects.toThrow();
  const again = await reviews.apply(s, await input("revert"), allow);
  await write(mixed + "late\n");
  await expect(reviews.undo(s, again.token!, allow)).rejects.toThrow();
  expect(await read()).toBe(mixed + "late\n");
}, 20000);

it("pairs edited renames and keeps counts above body bounds", async () => {
  await write(edit);
  await fs.rename(path.join(s.cwd, "notes"), path.join(s.cwd, "a\tč"));
  await write("0123456789\n".repeat(100000), "huge");
  const a = await reviews.summary(s);
  expect(a.files[0]).toMatchObject({ status: "R", oldPath: "notes", additions: 1, deletions: 1 });
  expect((await reviews.body(s, a.id, a.files[0].bodyKey)).diff).toContain("+edit");
  expect(a.files[1].additions).toBe(100000);
  await expect(reviews.body(s, a.id, a.files[1].bodyKey)).rejects.toThrow(/limit/);
});

it("refuses symlinks, capacity pressure, missing and recreated checkouts", async () => {
  const small = new Reviews(60000, 40 * 1024 ** 2);
  await write(edit);
  const a = await small.summary(s);
  await expect(small.summary(s)).rejects.toThrow(/capacity/);
  expect((await small.body(s, a.id, a.files[0].bodyKey)).diff).toContain("+edit");
  await small.collect(Infinity);
  for (const name of ["outside", ".env.local"]) {
    await fs.symlink(path.join(s.root, "notes"), path.join(s.cwd, name));
    await expect(reviews.summary(s)).rejects.toThrow();
    await fs.unlink(path.join(s.cwd, name));
  }
  const b = await reviews.summary(s);
  const rootGit = (...args: string[]) => execFileSync("git", args, { cwd: s.root });
  rootGit("worktree", "remove", "--force", "linked");
  await expect(reviews.summary(s)).rejects.toThrow();
  rootGit("worktree", "add", "-q", "linked", "topic");
  await expect(reviews.summary(s)).rejects.toThrow();
  await expect(reviews.body(s, b.id, b.files[0].bodyKey)).rejects.toThrow();
});

it("invalidates a warm clean inventory on tracked, ignored, mode and nested path changes", async () => {
  expect((await reviews.summary(s)).clean).toBe(true);
  await write(original.replace("line", "same"));
  await fs.mkdir(path.join(s.cwd, "nested"));
  await write("first\r\n \r\nlast", "nested/file with spaces");
  const a = await reviews.summary(s);
  expect(a.files.map(f => [f.path, f.additions, f.deletions])).toEqual([
    ["nested/file with spaces", 3, 0], ["notes", 1, 1]
  ]);
  const body = await reviews.body(s, a.id, a.files[0].bodyKey);
  expect(body.diff).toContain("+first\r\n+ \r\n+last\n\\ No newline");
  await write(original);
  await fs.chmod(path.join(s.cwd, "notes"), 0o755);
  await write("ignored\nnested/\n", ".gitignore");
  const b = await reviews.summary(s);
  expect(b.files.map(r => r.path)).toEqual([".gitignore", "notes"]);
  expect(b.files[1].label).toBe("Mode only");
  await write("notes\n", ".gitignore");
  await expect(reviews.summary(s)).rejects.toThrow();
});

it("keeps frozen objects through user pruning and rejects a restart, a conflict and an unsafe driver", async () => {
  await write(edit);
  git("add", "notes");
  const a = await reviews.summary(s);
  git("reset", "-q", "HEAD", "--", "notes");
  git("prune", "--expire=now");
  expect((await reviews.body(s, a.id, a.staged[0].bodyKey)).diff).toContain("+edit 2");
  await expect(new Reviews().body(s, a.id, a.staged[0].bodyKey)).rejects.toThrow(/expired/);
  git("config", "filter.example.clean", "false");
  await expect(reviews.summary(s)).rejects.toThrow(/unsupported/);
  git("config", "--unset", "filter.example.clean");
  const oid = git("rev-parse", "HEAD:notes").trim();
  execFileSync("git", ["update-index", "--index-info"], {
    cwd: s.cwd, input: `0 ${"0".repeat(40)}\tnotes\n100644 ${oid} 2\tnotes\n`
  });
  await expect(reviews.summary(s)).rejects.toThrow(/unsupported/);
});

it("checks admission across simultaneous owners and reclaims released objects", async () => {
  const small = new Reviews(60000, 40 * 1024 ** 2);
  try {
    await write(edit);
    const results = await Promise.allSettled([small.summary(s), small.summary({ ...s, threadId: "b" })]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
    await small.collect(Infinity);
    expect((await small.summary(s)).files).toHaveLength(1);
  } finally {
    await small.collect(Infinity);
  }
});

it("waits for running captures when several threads are opened at once", async () => {
  await write(edit);
  const tight = new Reviews(60000, 42 * 1024 ** 2);
  const all = await Promise.all(["a", "b", "c", "d", "e"].map((threadId) => tight.summary({ ...s, threadId })));
  expect(all.map((u) => u.threadId)).toEqual(["a", "b", "c", "d", "e"]);
  expect(all.every((u) => u.changedCount === 1)).toBe(true);
  await tight.collect(Infinity);
});

describe("files the review may not read", () => {
  const MiB = 1024 ** 2;
  const commit = (message = "more") => git("-c", "user.name=QA", "-c", "user.email=test@example.invalid", "commit", "-qm", message);
  const brief = (rows: Row[]) => rows.map(r => [r.path, r.status, r.label, ...(r.uncertain ? ["uncertain"] : [])]);
  const add = async (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(s.cwd, name)), { recursive: true });
      await write(text, name);
    }
    git("add", "-f", "--", ...Object.keys(files));
  };
  /** Opening the file fails, and so does asking Git for what it recorded. */
  async function seal(name: string) {
    await fs.chmod(path.join(s.cwd, name), 0o000);
    for (const spec of [`HEAD:${name}`, `:${name}`]) {
      let oid: string;
      try { oid = execFileSync("git", ["rev-parse", "--verify", "-q", spec], { cwd: s.cwd, encoding: "utf8" }).trim(); } catch { continue; }
      await fs.rm(path.join(s.root, ".git/objects", oid.slice(0, 2), oid.slice(2)), { force: true });
    }
  }
  /** Everything any capture wrote, and everything one answer sends. */
  async function leaks(root: string, answer: unknown, secret: string) {
    if (JSON.stringify(answer).includes(secret)) return true;
    for (const name of await fs.readdir(root, { recursive: true })) {
      const file = path.join(root, name);
      if (!(await fs.stat(file)).isFile()) continue;
      const raw = await fs.readFile(file);
      const text = /objects\/..\/./.test(name) || name.endsWith("manifest") ? inflateSync(raw) : raw;
      if (text.includes(secret)) return true;
    }
    return false;
  }
  let store: string;
  beforeEach(async () => {
    store = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "review-store-")));
    reviews = new Reviews(60_000, 256 * MiB, store);
  });
  afterEach(async () => {
    await reviews.collect(Infinity);
    await fs.rm(store, { recursive: true, force: true });
  });

  it("marks only the protected file and never opens it, on disk, staged or committed", async () => {
    await add({ ".env.example": "SECRET=one\n", "apps/private/deep/plan.md": "SECRET\n", "gone.pem": "SECRET pem\n" });
    commit();
    await write("SECRET=two\n", ".env.example");
    git("add", "-f", ".env.example");
    await write("SECRET=three\n", ".env.example");
    await write("SECRET moved\n", "apps/private/deep/plan.md");
    await write("SECRET new\n", ".env.local");
    await fs.rm(path.join(s.cwd, "gone.pem"));
    await write(edit);
    for (const name of [".env.example", "apps/private/deep/plan.md", ".env.local"]) await seal(name);
    const a = await reviews.summary(s);
    expect(brief(a.files)).toEqual([
      // Staged, then edited again: the file can be back at what was committed. Nobody looked.
      [".env.example", "M", "Protected", "uncertain"],
      [".env.local", "A", "Protected"],
      ["apps/private/deep/plan.md", "M", "Protected"],
      ["gone.pem", "D", "Protected"],
      ["notes", "M", null]
    ]);
    expect(brief(a.staged)).toEqual([[".env.example", "M", "Protected"]]);
    expect(brief(a.work).slice(0, 2)).toEqual([[".env.example", "M", "Protected"], [".env.local", "A", "Protected"]]);
    expect([a.changedCount, a.totalAdditions, a.totalDeletions, a.clean]).toEqual([5, 1, 1, false]);
    for (const row of a.files.filter(r => r.label)) {
      expect(row).toMatchObject({ additions: 0, deletions: 0, size: 0, left: "", right: "", oldPath: null });
      await expect(reviews.body(s, a.id, row.bodyKey)).rejects.toThrow(/never shown/);
      for (const action of ["stage", "unstage", "revert"] as const) {
        await expect(reviews.apply(s, { id: a.id, key: row.bodyKey, action, hunkIndex: 0, hunkHeader: "@@ -1 +1 @@", filePath: row.path }, allow)).rejects.toThrow(/never shown/);
      }
    }
    expect((await reviews.body(s, a.id, a.files.at(-1)!.bodyKey)).diff).toContain("+edit 2");
    expect(await leaks(store, a, "SECRET")).toBe(false);
    expect(await leaks(store, null, "edit 2")).toBe(true);
  });

  it("never pairs a protected file with the other half of a rename", async () => {
    await add({ ".env.sample": original.replaceAll("line", "SECRET"), "plain": original.replaceAll("line", "plain") });
    commit();
    git("mv", ".env.sample", "settings.txt");
    await write("now public\n", "settings.txt");
    git("add", "settings.txt");
    git("mv", "plain", "credentials.txt");
    const a = await reviews.summary(s);
    for (const rows of [a.files, a.staged]) expect(brief(rows)).toEqual([
      [".env.sample", "D", "Protected"], ["credentials.txt", "A", "Protected"], ["plain", "D", null], ["settings.txt", "A", null]
    ]);
    expect((await reviews.body(s, a.id, a.files[3].bodyKey)).diff).toContain("+now public");
    expect(await leaks(store, a, "SECRET")).toBe(false);
  });

  it("drops the row once Git calls the file clean, and says when it cannot know", async () => {
    await add({ ".env.example": "SECRET=one\n" });
    commit();
    await write("SECRET=two\n", ".env.example");
    const a = await reviews.summary(s);
    expect(brief(a.files)).toEqual([[".env.example", "M", "Protected"]]);
    await write("SECRET=2wo\n", ".env.example");
    // Another edit is another version, so a Viewed mark lapses.
    expect((await reviews.summary(s)).files[0].bodyKey).not.toBe(a.files[0].bodyKey);
    await write("SECRET=one\n", ".env.example");
    expect((await reviews.summary(s)).files).toEqual([]);
    git("rm", "-q", "--cached", ".env.example");
    const b = await reviews.summary(s);
    expect(brief(b.files)).toEqual([[".env.example", "M", "Protected", "uncertain"]]);
    expect(brief(b.staged)).toEqual([[".env.example", "D", "Protected"]]);
    expect(brief(b.work)).toEqual([[".env.example", "A", "Protected"]]);
  });

  it("marks a too large file on either side and keeps the rest", async () => {
    const big = "x".repeat(10 * MiB + 1);
    await add({ "was-big": big, "gets-big": "small\n" });
    commit();
    await write("small\n", "was-big");
    await write(big, "gets-big");
    await write(big, "new-big");
    await write(edit);
    const a = await reviews.summary(s);
    expect(brief(a.files)).toEqual([
      ["gets-big", "M", "Too large"], ["new-big", "A", "Too large"], ["notes", "M", null], ["was-big", "M", "Too large"]
    ]);
    expect([a.totalAdditions, a.totalDeletions]).toEqual([1, 1]);
    await expect(reviews.body(s, a.id, a.files[0].bodyKey)).rejects.toThrow(/too large/i);
    // A file nobody read can still go back to exactly what was committed.
    await write(big, "was-big");
    await fs.rm(path.join(s.cwd, "new-big"));
    expect(brief((await reviews.summary(s)).files)).toEqual([["gets-big", "M", "Too large"], ["notes", "M", null]]);
  });

  it("fills the 32 MiB budget in path order, the same way every time", async () => {
    for (const name of ["a", "b", "c", "d"]) await write(name.repeat(9 * MiB), name);
    await write("small\n", "e");
    const expected = [["a", "A", null], ["b", "A", null], ["c", "A", null], ["d", "A", "Too large"], ["e", "A", null]];
    expect(brief((await reviews.summary(s)).files)).toEqual(expected);
    expect(brief((await new Reviews(60_000, 256 * MiB, store).summary(s)).files)).toEqual(expected);
    // Both sides of a file count: the committed text needs room too.
    git("add", ".");
    commit();
    for (const name of ["a", "b", "c", "d"]) await write(name.toUpperCase().repeat(9 * MiB), name);
    expect(brief((await reviews.summary(s)).files)).toEqual([
      ["a", "M", null], ["b", "M", "Too large"], ["c", "M", "Too large"], ["d", "M", "Too large"]
    ]);
  }, 20000);
});
