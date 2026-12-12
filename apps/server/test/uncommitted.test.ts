import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Reviews, type Selection } from "../src/uncommitted.js";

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
  await write("x".repeat(10 * 1024 ** 2 + 1), "huge");
  await expect(reviews.summary(s)).rejects.toThrow(/limit/);
});

it("refuses protected inputs, symlinks, capacity pressure, missing and recreated checkouts", async () => {
  const small = new Reviews(60000, 40 * 1024 ** 2);
  await write(edit);
  const a = await small.summary(s);
  await expect(small.summary(s)).rejects.toThrow(/capacity/);
  expect((await small.body(s, a.id, a.files[0].bodyKey)).diff).toContain("+edit");
  await small.collect(Infinity);
  await write("no", ".env.local");
  await expect(reviews.summary(s)).rejects.toThrow(/unsupported/);
  await fs.unlink(path.join(s.cwd, ".env.local"));
  await fs.symlink(s.root, path.join(s.cwd, "outside"));
  await expect(reviews.summary(s)).rejects.toThrow();
  await fs.unlink(path.join(s.cwd, "outside"));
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
