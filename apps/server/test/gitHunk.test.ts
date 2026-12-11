import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyGitHunk, reapplyGitPatch, runGit, splitFileDiff } from "../src/git.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

const ORIGINAL = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
// Two hunks far apart: line 3 changed, line 35 changed and one line added after it.
const EDITED = ORIGINAL.replace("line 3\n", "line three\n").replace("line 35\n", "line thirty-five\nan extra line\n");

/** A repo with ORIGINAL committed and EDITED in the working tree. */
async function repoWithTwoHunks(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-hunk-test-"));
  tempDirs.push(dir);
  const git = (...args: string[]) => runGit(args, { cwd: dir });
  await git("init", "-b", "main");
  await git("config", "user.name", "Luka Kljajic");
  await git("config", "user.email", "luka.kljajic@outlook.com");
  await fs.writeFile(path.join(dir, "notes.txt"), ORIGINAL);
  await git("add", "notes.txt");
  await git("commit", "-m", "initial");
  await fs.writeFile(path.join(dir, "notes.txt"), EDITED);
  return fs.realpath(dir);
}

async function hunks(dir: string, cached = false) {
  const res = await runGit(["diff", ...(cached ? ["--cached"] : []), "--", "notes.txt"], { cwd: dir });
  return splitFileDiff(res.stdout).hunks;
}

describe("per-hunk actions (ADR 0048 D4)", () => {
  it("revert gives the same file as git checkout -p answering y then n", async () => {
    const ours = await repoWithTwoHunks();
    const theirs = await repoWithTwoHunks();
    const [first] = await hunks(ours);
    await applyGitHunk(ours, { filePath: "notes.txt", hunkIndex: 0, hunkHeader: first![0]!, action: "revert" });
    // The real thing: git checkout -p, discarding the first hunk and keeping the second.
    execFileSync("git", ["checkout", "-p", "--", "notes.txt"], { cwd: theirs, input: "y\nn\n", stdio: ["pipe", "ignore", "ignore"] });
    const a = await fs.readFile(path.join(ours, "notes.txt"), "utf8");
    const b = await fs.readFile(path.join(theirs, "notes.txt"), "utf8");
    expect(a).toBe(b);
    expect(a).toContain("line 3\n");
    expect(a).toContain("an extra line");
  });

  it("undo re-applies a reverted hunk", async () => {
    const dir = await repoWithTwoHunks();
    const [, second] = await hunks(dir);
    const { patch } = await applyGitHunk(dir, { filePath: "notes.txt", hunkIndex: 1, hunkHeader: second![0]!, action: "revert" });
    expect(await fs.readFile(path.join(dir, "notes.txt"), "utf8")).not.toContain("an extra line");
    await reapplyGitPatch(dir, { filePath: "notes.txt", patch });
    expect(await fs.readFile(path.join(dir, "notes.txt"), "utf8")).toBe(EDITED);
  });

  it("stages and unstages one hunk", async () => {
    const dir = await repoWithTwoHunks();
    const [, second] = await hunks(dir);
    const { status } = await applyGitHunk(dir, { filePath: "notes.txt", hunkIndex: 1, hunkHeader: second![0]!, action: "stage" });
    expect(status.files.find((f) => f.path === "notes.txt")).toMatchObject({ staged: true, unstaged: true });
    expect(await hunks(dir)).toHaveLength(1);
    const [staged] = await hunks(dir, true);
    expect(staged![0]).toBe(second![0]);
    await applyGitHunk(dir, { filePath: "notes.txt", hunkIndex: 0, hunkHeader: staged![0]!, action: "unstage" });
    expect(await hunks(dir, true)).toHaveLength(0);
    expect(await hunks(dir)).toHaveLength(2);
  });

  it("refuses a hunk whose header no longer matches", async () => {
    const dir = await repoWithTwoHunks();
    await expect(
      applyGitHunk(dir, { filePath: "notes.txt", hunkIndex: 0, hunkHeader: "@@ -1,1 +1,1 @@", action: "revert" })
    ).rejects.toMatchObject({ status: 409 });
    expect(await fs.readFile(path.join(dir, "notes.txt"), "utf8")).toBe(EDITED);
  });

  it("undo accepts only a patch for the named file", async () => {
    const dir = await repoWithTwoHunks();
    const evil = "diff --git a/other.txt b/other.txt\n--- a/other.txt\n+++ b/other.txt\n@@ -0,0 +1 @@\n+x\n";
    await expect(reapplyGitPatch(dir, { filePath: "notes.txt", patch: evil })).rejects.toMatchObject({ status: 400 });
    await expect(reapplyGitPatch(dir, { filePath: "../x", patch: evil })).rejects.toBeTruthy();
  });
});
