import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  discardGitChanges, getBranchDiff, getGitDiff, getGitStatus, getWorktreeActivity, invalidateGitCache, runGit
} from "../src/git.js";

const SECRET = "made-up-value-that-must-not-appear";
const tempDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function repo(tracked: Record<string, string> = {}): Promise<string> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "luka-protected-")));
  tempDirs.push(dir);
  await runGit(["init", "-b", "main"], { cwd: dir });
  await runGit(["config", "user.name", "Luka Kljajic"], { cwd: dir });
  await runGit(["config", "user.email", "luka.kljajic@outlook.com"], { cwd: dir });
  await write(dir, { "README.md": "# Test\n", ...tracked });
  await runGit(["add", "-A"], { cwd: dir });
  await runGit(["commit", "-m", "initial"], { cwd: dir });
  return dir;
}

async function write(dir: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), text, "utf8");
  }
}

/** Any open of these fails from here on, in the hub and in Git. The spies catch a swallowed one. */
async function lock(dir: string, names: string[]) {
  for (const name of names) await fs.chmod(path.join(dir, name), 0o000);
  invalidateGitCache(dir);
  return [vi.spyOn(fs, "readFile"), vi.spyOn(fs, "open")];
}

function expectUnopened(spies: Awaited<ReturnType<typeof lock>>, names: string[]) {
  const opened = spies.flatMap((spy) => spy.mock.calls.map((call) => String(call[0])));
  for (const name of names) expect(opened.filter((p) => p.endsWith(`/${name}`))).toEqual([]);
}

const UNTRACKED = [".env.local", "server.pem", "config/secrets.json"];

describe("protected files in Git status and the older diff", () => {
  it("lists untracked ones with unknown counts and no body", async () => {
    const dir = await repo({ "config/app.json": "{}\n" });
    await write(dir, { ...Object.fromEntries(UNTRACKED.map((n) => [n, `${SECRET}\n${SECRET}\n`])), "notes.txt": "one\ntwo\n" });
    await write(dir, { "secrets/token.txt": `${SECRET}\n` });
    const spies = await lock(dir, UNTRACKED);

    const status = await getGitStatus(dir);
    const rows = new Map(status.files.map((f) => [f.path, f]));
    for (const name of [...UNTRACKED, "secrets/"]) {
      expect(rows.get(name)).toMatchObject({ label: "Protected", untracked: true, additions: 0, deletions: 0 });
    }
    expect(rows.get("notes.txt")).toMatchObject({ additions: 2 });
    expect(rows.get("notes.txt")?.label).toBeUndefined();
    expect(status.totalAdditions).toBe(2);

    const { diff } = await getGitDiff(dir);
    for (const name of [...UNTRACKED, "secrets/"]) expect(diff).toContain(`diff --git a/${name} b/${name}\nProtected\n`);
    expect(diff).toContain("+two");
    expect(diff).not.toContain(SECRET);

    const one = await getGitDiff(dir, { filePath: ".env.local" });
    expect(one.diff).toBe("diff --git a/.env.local b/.env.local\nProtected\n");
    expectUnopened(spies, [...UNTRACKED, "token.txt"]);
  });

  it("never asks Git to read a changed tracked one, staged or not", async () => {
    const dir = await repo({ ".env.example": "A=1\n", "server.pem": "old\n", "src/app.ts": "a\n" });
    await write(dir, { ".env.example": `A=${SECRET}\nB=2\n`, "server.pem": `${SECRET} longer\n`, "src/app.ts": "a\nb\n" });
    await runGit(["add", "server.pem"], { cwd: dir });
    await write(dir, { "server.pem": `${SECRET} longer still\n` });
    const spies = await lock(dir, [".env.example", "server.pem"]);

    const status = await getGitStatus(dir);
    const rows = new Map(status.files.map((f) => [f.path, f]));
    expect(rows.get(".env.example")).toMatchObject({ label: "Protected", additions: 0, deletions: 0 });
    expect(rows.get("server.pem")).toMatchObject({ label: "Protected", additions: 0, deletions: 0 });
    expect(rows.get("src/app.ts")).toMatchObject({ additions: 1 });

    for (const staged of [false, true]) {
      const { diff } = await getGitDiff(dir, { staged });
      expect(diff).toContain("diff --git a/server.pem b/server.pem\nProtected\n");
      expect(diff).not.toContain(SECRET);
    }
    expect((await getGitDiff(dir)).diff).toContain("+b");
    expectUnopened(spies, [".env.example", "server.pem"]);
  });

  it("keeps a renamed protected file unread, even when asked for by its new name", async () => {
    const dir = await repo({ ".env.local": `${SECRET}\n`.repeat(5) });
    await runGit(["mv", ".env.local", "notes.txt"], { cwd: dir });
    invalidateGitCache(dir);

    const status = await getGitStatus(dir);
    expect(status.files).toEqual([expect.objectContaining({ path: "notes.txt", status: "R", label: "Protected" })]);
    for (const opts of [{ staged: true }, { staged: true, filePath: "notes.txt" }]) {
      const { diff } = await getGitDiff(dir, opts);
      expect(diff).toBe("diff --git a/notes.txt b/notes.txt\nProtected\n");
    }
  });

  it("does not follow an untracked link into a protected file", async () => {
    const dir = await repo();
    await write(dir, { ".env.local": `${SECRET}\n` });
    await fs.symlink(".env.local", path.join(dir, "shortcut.txt"));
    const { diff, files } = await getGitDiff(dir);
    expect(diff).not.toContain(SECRET);
    expect(files.map((f) => f.path)).toContain("shortcut.txt");
  });

  it("hides committed ones in a branch diff and marks worktree totals partial", async () => {
    const dir = await repo();
    await runGit(["checkout", "-b", "feat/x"], { cwd: dir });
    await write(dir, { "secrets/token.txt": `${SECRET}\n`, "a.txt": "a\n" });
    await runGit(["add", "-A"], { cwd: dir });
    await runGit(["commit", "-m", "add"], { cwd: dir });

    const branch = await getBranchDiff({ repoPath: dir, targetBranch: "main", sourceBranch: "feat/x" });
    expect(branch.diff).toContain("diff --git a/secrets/token.txt b/secrets/token.txt\nProtected\n");
    expect(branch.diff).toContain("+a");
    expect(branch.diff).not.toContain(SECRET);
    expect(branch.files.find((f) => f.path === "secrets/token.txt")).toMatchObject({ label: "Protected", additions: 0 });

    await write(dir, { "server.pem": `${SECRET}\n` });
    invalidateGitCache(dir);
    const activity = await getWorktreeActivity({
      repoPath: dir, threadId: "t", worktreePath: dir, worktreeBranch: "feat/x", targetBranch: "main"
    });
    expect(activity).toMatchObject({ changedCount: 1, totalAdditions: 0, partial: true });
  });

  it.each([
    ["by path", { paths: [".env.local", "server.pem"], includeUntracked: true }],
    ["all at once", { all: true, includeUntracked: true }]
  ])("still discards them %s", async (_name, opts) => {
    const dir = await repo({ "server.pem": "old\n" });
    await write(dir, { ".env.local": `${SECRET}\n`, "server.pem": `${SECRET} longer\n` });
    const after = await discardGitChanges(dir, opts);
    expect(after.clean).toBe(true);
    await expect(fs.access(path.join(dir, ".env.local"))).rejects.toThrow();
    expect(await fs.readFile(path.join(dir, "server.pem"), "utf8")).toBe("old\n");
  });
});
