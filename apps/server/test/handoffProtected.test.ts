import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { captureGitHandoff } from "../src/handoff/capture.js";
import { captureHandoffLedger } from "../src/handoff/service.js";

/** ADR 0058: the handoff patch reaches another engine, so a protected file is never read for it. */

const SECRET = "made-up-value-that-must-not-appear";
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function temp(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "luka-handoff-protected-")));
  tempDirs.push(dir);
  return dir;
}

async function write(dir: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text, "utf8");
  }
}

async function repo(tracked: Record<string, string> = {}) {
  const dir = await temp();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "Handoff Test");
  git("config", "user.email", "handoff@example.invalid");
  git("config", "commit.gpgsign", "false");
  const commit = () => {
    git("add", "-A");
    git("commit", "--allow-empty", "-m", "commit");
    return git("rev-parse", "HEAD");
  };
  await write(dir, { "README.md": "# Test\n", ...tracked });
  return { dir, git, commit, base: commit() };
}

/** Any open of these fails from here on, in the hub and in Git. */
async function lock(dir: string, names: string[]) {
  for (const name of names) await chmod(path.join(dir, name), 0o000);
}

/** The stored copies of these versions can no longer be opened either. */
async function lockStored(r: Awaited<ReturnType<typeof repo>>, revisions: string[]) {
  for (const revision of revisions) {
    const id = r.git("rev-parse", revision);
    await chmod(path.join(r.dir, ".git", "objects", id.slice(0, 2), id.slice(2)), 0o000);
  }
}

/** A filter Git runs whenever it reads one of these from the folder, even when nothing fails. */
async function tripwire(r: Awaited<ReturnType<typeof repo>>, names: string[]) {
  const log = path.join(r.dir, ".git", "tripwire.log");
  r.git("config", "filter.tripwire.clean", `echo %f >> '${log}'; cat`);
  await writeFile(path.join(r.dir, ".git", "info", "attributes"), names.map((n) => `${n} filter=tripwire\n`).join(""));
  return () => readFile(log, "utf8").catch(() => "");
}

const unread = (file: string, status: string) => ({ path: file, status, additions: null, deletions: null, hunks: [] });
const block = (file: string, label = "Protected") => `diff --git a/${file} b/${file}\n${label}\n`;
const WITHHELD = "Withheld: may be a protected file under a new name";

describe("protected files in the handoff patch", () => {
  it("lists untracked ones with unknown counts and never opens them", async () => {
    const r = await repo();
    const names = [".env.local", "server.pem", "config/secrets.json", "secrets/token.txt"];
    await write(r.dir, { ...Object.fromEntries(names.map((n) => [n, `${SECRET}\n`])), "notes.txt": "one\ntwo\n" });
    await symlink(".env.local", path.join(r.dir, "shortcut.txt"));
    await lock(r.dir, names);

    const { patch, truth, complete } = await captureGitHandoff(r.dir);
    expect(complete).toBe(true);
    for (const name of names) {
      expect(truth.files).toContainEqual(unread(name, "added"));
      expect(patch).toContain(block(name));
    }
    expect(truth.files.find((f) => f.path === "notes.txt")).toMatchObject({ additions: 2 });
    expect(patch).toContain("+two");
    expect(patch).not.toContain(SECRET);
  });

  it("applies the rule to the whole path when the thread works inside a protected folder", async () => {
    const r = await repo();
    await write(r.dir, { "private/tools/plain.txt": `${SECRET}\n` });
    await lock(r.dir, ["private/tools/plain.txt"]);

    const { patch, truth } = await captureGitHandoff(path.join(r.dir, "private", "tools"));
    expect(truth.files).toEqual([unread("plain.txt", "added")]);
    expect(patch).not.toContain(SECRET);
  });

  it("never reads a changed tracked one: committed, staged, unstaged or only touched", async () => {
    const r = await repo({
      ".env.example": "A=1\n", "server.pem": "old\n", "secrets/touched.txt": "same\n",
      "private/done.txt": "done\n", "secrets/clean.txt": "clean\n", "src/app.ts": "function run() {\n  1;\n  2;\n  3;\n  4;\n  a;\n}\n"
    });
    await write(r.dir, { "private/done.txt": `${SECRET} committed\n` });
    r.commit();
    await write(r.dir, { "server.pem": `${SECRET} staged\n` });
    r.git("add", "server.pem");
    await write(r.dir, {
      "server.pem": `${SECRET} staged, then edited\n`, ".env.example": `A=${SECRET}\n`, "secrets/touched.txt": "same\n",
      "src/app.ts": "function run() {\n  1;\n  2;\n  3;\n  4;\n  b;\n}\n"
    });
    const names = [".env.example", "server.pem", "private/done.txt"];
    const all = [...names, "secrets/touched.txt", "secrets/clean.txt"];
    const reads = await tripwire(r, all);
    await lockStored(r, [`${r.base}:.env.example`, `${r.base}:server.pem`, `${r.base}:private/done.txt`, "HEAD:private/done.txt", ":server.pem"]);

    const check = async () => {
      const { patch, truth, complete } = await captureGitHandoff(r.dir, r.base);
      expect(complete).toBe(true);
      for (const name of names) expect(truth.files).toContainEqual(unread(name, "modified"));
      expect(truth.files.map((f) => f.path)).not.toContain("secrets/clean.txt");
      expect(truth.files.find((f) => f.path === "src/app.ts")).toMatchObject({ additions: 1, deletions: 1, hunks: ["function run() {"] });
      expect(patch).toContain("+  b;");
      expect(patch).not.toContain(SECRET);
      expect(await reads()).toBe("");
    };
    await check();
    // The new mode also leaves every one of them for Git to look at again.
    await lock(r.dir, all);
    await check();
  });

  it.each([
    ["staged", async (r: Awaited<ReturnType<typeof repo>>) => { r.git("mv", ".env.local", "notes.txt"); }],
    ["committed", async (r: Awaited<ReturnType<typeof repo>>) => { r.git("mv", ".env.local", "notes.txt"); r.commit(); }],
    ["not staged", async (r: Awaited<ReturnType<typeof repo>>) => { await rename(path.join(r.dir, ".env.local"), path.join(r.dir, "notes.txt")); }]
  ])("keeps a protected file unread under its new name, %s", async (_name, move) => {
    const r = await repo({ ".env.local": `${SECRET}\n`.repeat(5), "other.txt": "a\n" });
    await move(r);
    await write(r.dir, { "other.txt": "a\nb\n" });
    await lockStored(r, [`${r.base}:.env.local`]);

    const { patch, truth, complete } = await captureGitHandoff(r.dir, r.base);
    expect(complete).toBe(true);
    expect(truth.files).toContainEqual(unread(".env.local", "deleted"));
    expect(truth.files).toContainEqual(unread("notes.txt", "added"));
    expect(patch).toContain(block(".env.local"));
    expect(patch).toContain(block("notes.txt", WITHHELD));
    expect(patch).toContain("+b");
    expect(patch).not.toContain(SECRET);
  });

  it("withholds what disappeared when a protected name appeared", async () => {
    const r = await repo({ "config.txt": `${SECRET}\n`.repeat(5) });
    r.git("mv", "config.txt", ".env.local");
    await lockStored(r, [`${r.base}:config.txt`]);

    const { patch, truth } = await captureGitHandoff(r.dir, r.base);
    expect(truth.files).toContainEqual(unread("config.txt", "deleted"));
    expect(patch).toContain(block("config.txt", WITHHELD));
    expect(patch).not.toContain(SECRET);
  });

  it("remembers a protected name that only the commits in between had", async () => {
    const r = await repo();
    await write(r.dir, { ".env.local": `${SECRET}\n` });
    r.commit();
    r.git("mv", ".env.local", "notes.txt");
    r.commit();

    const { patch, truth } = await captureGitHandoff(r.dir, r.base);
    expect(truth.files).toContainEqual(unread("notes.txt", "added"));
    expect(truth.files).toContainEqual(unread(".env.local", "modified"));
    expect(patch).not.toContain(SECRET);
  });

  it("does not let a removed file's name bring in the folder that replaced it", async () => {
    const r = await repo({ config: "plain\n", ".env.local": `${SECRET}\n`.repeat(5) });
    r.git("rm", "-q", "config");
    await mkdir(path.join(r.dir, "config"));
    r.git("mv", ".env.local", "config/moved.txt");

    const { patch, truth } = await captureGitHandoff(r.dir, r.base);
    expect(truth.files).toContainEqual(unread("config/moved.txt", "added"));
    expect(patch).toContain("-plain");
    expect(patch).not.toContain(SECRET);
  });

  it("keeps them out of every file a handoff writes", async () => {
    const r = await repo({ "server.pem": "old\n" });
    const hubDir = await temp();
    const db = new HubDatabase(":memory:");
    const workspace = db.upsertWorkspace({ id: "ws_p", name: "w", path: r.dir, kind: "repo", defaultAgent: "claude" });
    const thread = db.createThread({ workspaceId: workspace.id, title: "t", activeAgent: "claude" });
    await write(r.dir, { "server.pem": `${SECRET}\n` });
    const start = r.commit();
    await write(r.dir, { "server.pem": `${SECRET} again\n`, ".env.local": `${SECRET}\n`, "a.txt": "a\n" });
    await captureHandoffLedger({
      db, hubDir, thread, cwd: r.dir,
      turn: { agent: "claude", events: [], messageId: null, baseHead: start, onUsageCredits: false }
    });
    db.close();

    const written = await readdir(hubDir, { recursive: true, withFileTypes: true });
    const files = written.filter((entry) => entry.isFile());
    const texts = await Promise.all(files.map((entry) => readFile(path.join(entry.parentPath, entry.name), "utf8")));
    expect(files.filter((entry) => entry.name.endsWith(".diff"))).toHaveLength(2);
    expect(texts.join("")).toContain("+a");
    expect(texts.join("")).not.toContain(SECRET);
  });
});
