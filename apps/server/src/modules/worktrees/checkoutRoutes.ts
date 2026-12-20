import fs from "node:fs/promises";
import path from "node:path";
import { resolveSafePath, type FileChangeSummary } from "@luka-ai-hub/core";
import { countAheadCommits, getBranchDiff, getGitDiff, getGitStatus, getHeadBranch } from "../../git.js";
import type { AppHono } from "../../infra/context.js";
import { HttpError } from "../../infra/http.js";
import { isProtectedPath } from "../../protectedPaths.js";
import { isPathWithinRoot } from "../../workspaces.js";
import type { WorktreeCheckout } from "./checkout.js";

export function registerCheckoutReadRoutes(app: AppHono, resolveRepoGitDir: WorktreeCheckout["resolveRepoGitDir"]): void {
  app.get("/api/git/status", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const { workspace, thread, targetDir } = await resolveRepoGitDir({ workspaceId, threadId });
    const hasActiveWorktree = Boolean(
      thread?.worktreePath && thread?.worktreeBranch && targetDir === thread.worktreePath
    );
    const status = await getGitStatus(targetDir, {
      worktreePath: hasActiveWorktree ? thread?.worktreePath ?? null : null,
      worktreeBranch: hasActiveWorktree ? thread?.worktreeBranch ?? null : null
    });
    let aheadCommits = 0;
    let targetBranch: string | undefined;
    if (hasActiveWorktree && thread?.worktreeBranch) {
      targetBranch = await getHeadBranch(workspace.path);
      aheadCommits = await countAheadCommits(workspace.path, targetBranch, thread.worktreeBranch);
    }
    return c.json({
      workspaceId: workspace.id,
      threadId: thread?.id ?? null,
      ...status,
      ...(targetBranch ? { targetBranch, aheadCommits } : {})
    });
  });

  app.get("/api/git/diff", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const filePath = c.req.query("filePath") || undefined;
    const staged = c.req.query("staged") === "1" || c.req.query("staged") === "true";
    const { workspace, thread, targetDir } = await resolveRepoGitDir({ workspaceId, threadId });
    // Branch scope (ADR 0048 D3): everything committed on this branch since it left the default branch.
    if (c.req.query("scope") === "branch") {
      const baseBranch = await getHeadBranch(workspace.path);
      const sourceBranch =
        thread?.worktreePath && thread.worktreeBranch && targetDir === thread.worktreePath
          ? thread.worktreeBranch
          : (await getGitStatus(targetDir)).branch;
      const same = !sourceBranch || sourceBranch === baseBranch || sourceBranch === "HEAD";
      const committed = same
        ? { diff: "", files: [] as FileChangeSummary[], truncated: false }
        : await getBranchDiff({ repoPath: workspace.path, targetBranch: baseBranch, sourceBranch, filePath });
      return c.json({
        workspaceId: workspace.id,
        threadId: thread?.id ?? null,
        scope: "branch",
        baseBranch,
        sourceBranch: sourceBranch ?? null,
        ...committed
      });
    }
    const diff = await getGitDiff(targetDir, { filePath, staged });
    const hasActiveWorktree = Boolean(
      thread?.worktreePath && thread?.worktreeBranch && targetDir === thread.worktreePath
    );
    let branchDiff:
      | {
          baseBranch: string;
          aheadCommits: number;
          diff: string;
          files: FileChangeSummary[];
          truncated: boolean;
        }
      | undefined;
    if (hasActiveWorktree && thread?.worktreeBranch && diff.files.length === 0 && !staged) {
      const baseBranch = await getHeadBranch(workspace.path);
      const aheadCommits = await countAheadCommits(
        workspace.path,
        baseBranch,
        thread.worktreeBranch
      );
      if (aheadCommits > 0) {
        const committed = await getBranchDiff({
          repoPath: workspace.path,
          targetBranch: baseBranch,
          sourceBranch: thread.worktreeBranch,
          filePath
        });
        branchDiff = { baseBranch, aheadCommits, ...committed };
      }
    }
    return c.json({
      workspaceId: workspace.id,
      threadId: thread?.id ?? null,
      worktreePath: hasActiveWorktree ? thread?.worktreePath ?? null : null,
      worktreeBranch: hasActiveWorktree ? thread?.worktreeBranch ?? null : null,
      ...diff,
      ...(branchDiff ? { branchDiff } : {})
    });
  });

  app.get("/api/git/file", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const rawPath = c.req.query("filePath")?.trim() ?? "";
    if (!rawPath || rawPath.includes("\0")) {
      throw new HttpError(400, "filePath is required.");
    }
    if (
      path.isAbsolute(rawPath) ||
      rawPath.startsWith("\\") ||
      rawPath.split(/[/\\]+/).some((seg) => seg === ".." || seg === ".git" || seg === ".hub")
    ) {
      throw new HttpError(400, "Invalid workspace filePath.");
    }
    if (!/\.(md|markdown)$/i.test(rawPath)) {
      throw new HttpError(400, "Only Markdown (.md / .markdown) files can be read here.");
    }
    if (isProtectedPath(rawPath)) {
      throw new HttpError(403, "Content of protected files is never shown.");
    }

    const { workspace, thread, targetDir } = await resolveRepoGitDir({ workspaceId, threadId });
    let absPath: string;
    try {
      absPath = resolveSafePath(targetDir, rawPath);
    } catch {
      throw new HttpError(400, "filePath escapes workspace root.");
    }

    let lstat;
    try {
      lstat = await fs.lstat(absPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        throw new HttpError(404, `File not found: ${rawPath}`);
      }
      throw err;
    }

    const [realTargetDir, realFile] = await Promise.all([
      fs.realpath(targetDir),
      fs.realpath(absPath).catch(() => absPath)
    ]);
    if (!isPathWithinRoot(realFile, realTargetDir)) {
      throw new HttpError(400, "filePath symlink escapes workspace root.");
    }
    const realRel = path.relative(realTargetDir, realFile).replaceAll(path.sep, "/");
    if (isProtectedPath(realRel)) {
      throw new HttpError(403, "Content of protected files is never shown.");
    }
    if (!lstat.isFile()) {
      throw new HttpError(400, "Requested path is not a regular file.");
    }
    const MAX_GIT_MARKDOWN_BYTES = 2 * 1024 * 1024;
    if (lstat.size > MAX_GIT_MARKDOWN_BYTES) {
      throw new HttpError(413, "Markdown file exceeds 2 MB preview limit.");
    }

    const content = await fs.readFile(realFile, "utf8");
    return c.json({
      workspaceId: workspace.id,
      threadId: thread?.id ?? null,
      path: rawPath,
      content,
      sizeBytes: lstat.size
    });
  });
}
