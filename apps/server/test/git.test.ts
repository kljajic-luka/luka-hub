import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertPersonalGitIdentity,
  commitGitChanges,
  discardGitChanges,
  ensureThreadWorktree,
  getBrainSyncStatus,
  getBranchDiff,
  getGitDiff,
  getGitStatus,
  getWorktreeActivity,
  isRemoteAllowedForGithubUser,
  mergeThreadWorktreeToMain,
  runGit,
  syncGlobalBrain
} from "../src/git.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function initTempRepo(opts: { name?: string; email?: string } = {}): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-git-test-"));
  tempDirs.push(dir);
  await runGit(["init", "-b", "main"], { cwd: dir });
  await runGit(["config", "user.name", opts.name ?? "Luka Kljajic"], { cwd: dir });
  await runGit(["config", "user.email", opts.email ?? "luka.kljajic@outlook.com"], { cwd: dir });
  await fs.writeFile(path.join(dir, "README.md"), "# Test Repo\n", "utf8");
  await runGit(["add", "README.md"], { cwd: dir });
  await runGit(["commit", "-m", "initial commit"], { cwd: dir });
  return fs.realpath(dir);
}

describe("git worktree & safety helpers", () => {
  it("creates isolated thread worktrees, inspects diffs, discards, commits locally, and merges cleanly", async () => {
    const repo = await initTempRepo();

    const wt = await ensureThreadWorktree({
      repoPath: repo,
      threadId: "thread-abc12345",
      threadTitle: "Build Worktree Diff"
    });
    expect(wt.created).toBe(true);
    expect(wt.worktreeBranch).toBe("feat/build-worktree-diff");
    expect(wt.worktreePath).toContain(path.join(".hub", "worktrees", "thread-abc12345"));

    // Main repo remains clean even with .hub/worktrees inside it (.git/info/exclude)
    const mainStatus = await getGitStatus(repo);
    expect(mainStatus.clean).toBe(true);

    // Edit file inside isolated worktree
    await fs.writeFile(path.join(wt.worktreePath, "README.md"), "# Test Repo\nUpdated in worktree\n", "utf8");
    await fs.writeFile(path.join(wt.worktreePath, "temp.txt"), "discard me\n", "utf8");

    const wtStatus = await getGitStatus(wt.worktreePath, {
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch
    });
    expect(wtStatus.changedCount).toBe(2);
    expect(wtStatus.totalAdditions).toBe(2);
    expect(wtStatus.totalDeletions).toBe(0);
    expect(wtStatus.files.find((f) => f.path === "temp.txt")?.additions).toBe(1);

    const diff = await getGitDiff(wt.worktreePath);
    expect(diff.diff).toContain("+Updated in worktree");
    expect(diff.diff).toContain("+discard me");

    // Discard untracked temp.txt
    const afterDiscard = await discardGitChanges(wt.worktreePath, {
      paths: ["temp.txt"],
      includeUntracked: true
    });
    expect(afterDiscard.files.map((f) => f.path)).toEqual(["README.md"]);

    // Local commit in worktree
    const committed = await commitGitChanges(wt.worktreePath, {
      message: "feat: update readme in worktree"
    });
    expect(committed.sha).toBeTruthy();
    expect(committed.branch).toBe(wt.worktreeBranch);

    // Merge worktree back to main cleanly
    const merged = await mergeThreadWorktreeToMain({
      repoPath: repo,
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch
    });
    expect(merged.merged).toBe(true);
    expect(merged.targetBranch).toBe("main");
    expect(merged.cleanedUp).toBe(true);

    const mainReadme = await fs.readFile(path.join(repo, "README.md"), "utf8");
    expect(mainReadme).toContain("Updated in worktree");
  });

  it("blocks company git identities and aborts merge conflicts cleanly", async () => {
    const repo = await initTempRepo({
      name: "Work User",
      email: "luka@hireai.com"
    });

    await expect(assertPersonalGitIdentity(repo)).rejects.toThrow(/Blocked company git identity/i);

    // Fix repo identity to personal
    await runGit(["config", "user.name", "Luka Kljajic"], { cwd: repo });
    await runGit(["config", "user.email", "luka.kljajic@outlook.com"], { cwd: repo });

    const wt = await ensureThreadWorktree({
      repoPath: repo,
      threadId: "thread-conflict1",
      threadTitle: "Conflict Test"
    });

    await fs.writeFile(path.join(wt.worktreePath, "README.md"), "# Worktree Version\n", "utf8");
    await commitGitChanges(wt.worktreePath, { message: "wt change" });

    await fs.writeFile(path.join(repo, "README.md"), "# Main Version\n", "utf8");
    await commitGitChanges(repo, { message: "main change" });

    await expect(
      mergeThreadWorktreeToMain({
        repoPath: repo,
        worktreePath: wt.worktreePath,
        worktreeBranch: wt.worktreeBranch
      })
    ).rejects.toThrow(/Merge conflict/i);

    // Main repo must be clean after conflict abort
    const mainStatus = await getGitStatus(repo);
    expect(mainStatus.clean).toBe(true);
  });

  it("validates personal GitHub owners and syncs only Markdown files in Global Brain", async () => {
    expect(isRemoteAllowedForGithubUser("https://github.com/kljajic-luka/luka-brain.git", "kljajic-luka")).toBe(true);
    expect(isRemoteAllowedForGithubUser("git@github.com:kljajic-luka/luka-brain.git", "kljajic-luka")).toBe(true);
    expect(isRemoteAllowedForGithubUser("https://github.com/hireai-org/luka-brain.git", "kljajic-luka")).toBe(false);

    const bareRemote = await fs.mkdtemp(path.join(os.tmpdir(), "luka-brain-remote-"));
    tempDirs.push(bareRemote);
    await runGit(["init", "--bare", "-b", "main"], { cwd: bareRemote });

    const brainDir = await initTempRepo();
    await runGit(["remote", "add", "origin", bareRemote], { cwd: brainDir });
    await runGit(["push", "-u", "origin", "main"], { cwd: brainDir });

    await fs.writeFile(path.join(brainDir, "STATE.md"), "# State\n\n- Synced\n", "utf8");
    await fs.writeFile(path.join(brainDir, ".env"), "SECRET=never-commit", "utf8");
    await fs.writeFile(path.join(brainDir, "hub.sqlite"), "binary", "utf8");

    const status = await getBrainSyncStatus(brainDir);
    expect(status.markdownChanges.map((f) => f.path)).toEqual(["STATE.md"]);
    expect(status.blockedNonMarkdown).toContain(".env");
    expect(status.blockedNonMarkdown).toContain("hub.sqlite");

    // Without confirmPush: commits Markdown locally, skips push
    const drySync = await syncGlobalBrain(brainDir, {
      action: "sync",
      confirmPush: false
    });
    expect(drySync.committed).toBe(true);
    expect(drySync.pushed).toBe(false);
    expect(drySync.pushSkippedReason).toContain("confirmPush");

    // With confirmPush: pushes Markdown commit to bare remote, never .env or hub.sqlite
    const fullSync = await syncGlobalBrain(brainDir, {
      action: "push",
      confirmPush: true
    });
    expect(fullSync.pushed).toBe(true);

    const lsTree = await runGit(["ls-tree", "-r", "--name-only", "HEAD"], { cwd: brainDir });
    expect(lsTree.stdout).toContain("STATE.md");
    expect(lsTree.stdout).not.toContain(".env");
    expect(lsTree.stdout).not.toContain("hub.sqlite");
  });

  it("uses clean -2 collision suffixes and auto-upgrades placeholder branches on first substantive prompt", async () => {
    const repo = await initTempRepo();

    const first = await ensureThreadWorktree({
      repoPath: repo,
      threadId: "thread-collision-1",
      threadTitle: "Add mascot animations"
    });
    expect(first.worktreeBranch).toBe("feat/add-mascot-animations");

    const second = await ensureThreadWorktree({
      repoPath: repo,
      threadId: "thread-collision-2",
      threadTitle: "Add mascot animations"
    });
    expect(second.worktreeBranch).toBe("feat/add-mascot-animations-2");

    const placeholder = await ensureThreadWorktree({
      repoPath: repo,
      threadId: "thread-placeholder",
      threadTitle: "New thread"
    });
    expect(placeholder.worktreeBranch).toBe("chore/new-session");

    const upgraded = await ensureThreadWorktree({
      repoPath: repo,
      threadId: "thread-placeholder",
      threadTitle: "New thread",
      prompt: "Fix Safari refresh bug on iOS",
      existingWorktreePath: placeholder.worktreePath,
      existingWorktreeBranch: placeholder.worktreeBranch
    });
    expect(upgraded.created).toBe(false);
    expect(upgraded.worktreeBranch).toBe("fix/safari-refresh-bug-ios");
  });

  it("serializes concurrent worktree creation on the same repo without collisions or lock errors", async () => {
    const repo = await initTempRepo();
    const [a, b, c] = await Promise.all([
      ensureThreadWorktree({
        repoPath: repo,
        threadId: "parallel-1",
        threadTitle: "Implement metrics"
      }),
      ensureThreadWorktree({
        repoPath: repo,
        threadId: "parallel-2",
        threadTitle: "Implement metrics"
      }),
      ensureThreadWorktree({
        repoPath: repo,
        threadId: "parallel-3",
        threadTitle: "Implement metrics"
      })
    ]);
    const branches = new Set([a.worktreeBranch, b.worktreeBranch, c.worktreeBranch]);
    expect(branches.size).toBe(3);
    expect(a.created).toBe(true);
    expect(b.created).toBe(true);
    expect(c.created).toBe(true);
  });

  it("reports uncommitted and committed-ahead worktree activity and branch diffs, and skips removed worktrees", async () => {
    const repo = await initTempRepo();
    const wt = await ensureThreadWorktree({
      repoPath: repo,
      threadId: "wt-activity-1",
      threadTitle: "Add metrics card"
    });
    await fs.writeFile(path.join(wt.worktreePath, "README.md"), "# Test Repo\nLine 2\n", "utf8");
    await fs.writeFile(path.join(wt.worktreePath, "notes.md"), "hello\n", "utf8");

    const uncommitted = await getWorktreeActivity({
      repoPath: repo,
      threadId: "wt-activity-1",
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch
    });
    expect(uncommitted).toMatchObject({
      threadId: "wt-activity-1",
      branch: wt.worktreeBranch,
      targetBranch: "main",
      changedCount: 2,
      totalAdditions: 2,
      aheadCommits: 0
    });

    await commitGitChanges(wt.worktreePath, { message: "feat: add metrics and notes" });

    const committed = await getWorktreeActivity({
      repoPath: repo,
      threadId: "wt-activity-1",
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch
    });
    expect(committed).toMatchObject({
      threadId: "wt-activity-1",
      changedCount: 0,
      aheadCommits: 1,
      targetBranch: "main"
    });

    const filteredBranchDiff = await getBranchDiff({
      repoPath: repo,
      targetBranch: "main",
      sourceBranch: wt.worktreeBranch,
      filePath: "notes.md"
    });
    expect(filteredBranchDiff.files.map((f) => f.path).sort()).toEqual(["README.md", "notes.md"]);
    expect(filteredBranchDiff.diff).toContain("+hello");
    expect(filteredBranchDiff.diff).not.toContain("+Line 2");

    await fs.rm(wt.worktreePath, { recursive: true, force: true });
    const missing = await getWorktreeActivity({
      repoPath: repo,
      threadId: "wt-activity-1",
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch
    });
    expect(missing).toBeNull();
  });
});
