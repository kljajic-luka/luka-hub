import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { scrubPersonalEnv, type FileChangeSummary } from "@luka-ai-hub/core";
import {
  deriveBranchName,
  isPlaceholderBranch,
  validateBranchName
} from "./branchName.js";
import { isProtectedPath, PROTECTED_LABEL } from "./protectedPaths.js";

export { deriveBranchName, isPlaceholderBranch, validateBranchName };

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "GitError";
  }
}

export class GitSecurityError extends GitError {
  constructor(message: string) {
    super(403, message);
    this.name = "GitSecurityError";
  }
}

export interface GitRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface GitStatusResult {
  branch: string;
  clean: boolean;
  ahead: number;
  behind: number;
  worktreePath: string | null;
  worktreeBranch: string | null;
  isWorktree: boolean;
  /** Commits on `worktreeBranch` ahead of the repository's current branch (`targetBranch`). */
  aheadCommits?: number;
  targetBranch?: string;
  files: FileChangeSummary[];
  changedCount: number;
  totalAdditions: number;
  totalDeletions: number;
}

export interface ThreadWorktreeSummary {
  threadId: string;
  branch: string;
  targetBranch: string;
  changedCount: number;
  totalAdditions: number;
  totalDeletions: number;
  aheadCommits: number;
  /** A file was not read, so the totals leave it out. */
  partial?: boolean;
}

export interface BrainSyncStatus {
  brainDir: string;
  isGitRepo: boolean;
  branch: string;
  remoteConfigured: boolean;
  remoteName: string | null;
  remoteUrl: string | null;
  remoteOwnerAllowed: boolean;
  ahead: number;
  behind: number;
  markdownChanges: FileChangeSummary[];
  blockedNonMarkdown: string[];
  clean: boolean;
}

export interface BrainSyncResult {
  action: "status" | "pull" | "push" | "sync";
  pulled: boolean;
  committed: boolean;
  commitSha?: string;
  pushed: boolean;
  pushSkippedReason?: string;
  status: BrainSyncStatus;
}

const COMPANY_IDENTITY_PATTERN = /hireai|nebcore|nebguard/i;
const MAX_DIFF_BYTES = 200 * 1024;
const GIT_STATUS_CACHE_TTL_MS = 3_000;

const READ_ONLY_GIT_SUBCOMMANDS = new Set([
  "status",
  "diff",
  "rev-parse",
  "rev-list",
  "for-each-ref",
  "show-ref",
  "log",
  "symbolic-ref",
  "remote",
  "ls-remote"
]);

const gitStatusCache = new Map<string, { at: number; value: GitStatusResult }>();

export function invalidateGitCache(dir?: string): void {
  if (!dir) {
    gitStatusCache.clear();
    return;
  }
  const resolved = path.resolve(dir);
  for (const key of gitStatusCache.keys()) {
    if (key === resolved || key.startsWith(resolved + path.sep) || resolved.startsWith(key + path.sep)) {
      gitStatusCache.delete(key);
    }
  }
}

export async function runGit(
  args: string[],
  opts: { cwd: string; allowFailure?: boolean; timeoutMs?: number }
): Promise<GitRunResult> {
  const firstFlagIdx = args.findIndex((a) => !a.startsWith("-"));
  const subcmd = firstFlagIdx >= 0 ? args[firstFlagIdx] : undefined;
  const readOnly = Boolean(subcmd && READ_ONLY_GIT_SUBCOMMANDS.has(subcmd));
  const finalArgs = readOnly && !args.includes("--no-optional-locks") ? ["--no-optional-locks", ...args] : args;
  const env = scrubPersonalEnv(process.env, [/^GIT_AUTHOR_/i, /^GIT_COMMITTER_/i]);
  if (readOnly) {
    env.GIT_OPTIONAL_LOCKS = "0";
  }

  try {
    const { stdout, stderr } = await execFileAsync("git", finalArgs, {
      cwd: opts.cwd,
      env,
      maxBuffer: 8 * 1024 * 1024,
      timeout: opts.timeoutMs ?? 15000
    });
    return { stdout: String(stdout), stderr: String(stderr), exitCode: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    const exitCode = typeof e.code === "number" ? e.code : 1;
    const stdout = typeof e.stdout === "string" ? e.stdout : "";
    const stderr = typeof e.stderr === "string" ? e.stderr : (e.message ?? "git command failed");
    if (opts.allowFailure) {
      return { stdout, stderr, exitCode };
    }
    throw new GitError(500, stderr.trim() || `git ${args[0]} failed`);
  }
}

export async function isGitRepoWithHead(dir: string): Promise<boolean> {
  const inside = await runGit(["rev-parse", "--is-inside-work-tree"], {
    cwd: dir,
    allowFailure: true
  });
  if (inside.exitCode !== 0 || inside.stdout.trim() !== "true") {
    return false;
  }
  const head = await runGit(["rev-parse", "--verify", "HEAD"], {
    cwd: dir,
    allowFailure: true
  });
  return head.exitCode === 0;
}

export async function assertPersonalGitIdentity(
  dir: string,
  overrides?: { name?: string; email?: string }
): Promise<{ name: string; email: string }> {
  let name = overrides?.name?.trim() || "";
  let email = overrides?.email?.trim() || "";

  if (!name) {
    const res = await runGit(["config", "user.name"], { cwd: dir, allowFailure: true });
    name = res.stdout.trim();
  }
  if (!email) {
    const res = await runGit(["config", "user.email"], { cwd: dir, allowFailure: true });
    email = res.stdout.trim();
  }

  if (!name || !email) {
    throw new GitSecurityError(
      "Git author user.name and user.email are required (set repo git config or PERSONAL_GIT_NAME / PERSONAL_GIT_EMAIL)."
    );
  }

  if (COMPANY_IDENTITY_PATTERN.test(name) || COMPANY_IDENTITY_PATTERN.test(email)) {
    throw new GitSecurityError(
      `Blocked company git identity (${email}); only personal git identities are allowed.`
    );
  }

  return { name, email };
}

function sanitizeThreadId(threadId: string): string {
  const clean = threadId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!clean) {
    throw new GitError(400, "Invalid threadId for worktree");
  }
  return clean;
}

/**
 * Resolves a collision-free local branch name (`baseBranch`, or `baseBranch-2`, `-3`, ...).
 */
export async function resolveUniqueBranchName(repoPath: string, baseBranch: string): Promise<string> {
  const realRepo = await fs.realpath(repoPath);
  for (let suffix = 1; suffix <= 99; suffix += 1) {
    const candidate = suffix === 1 ? baseBranch : `${baseBranch}-${suffix}`;
    const check = await runGit(["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`], {
      cwd: realRepo,
      allowFailure: true
    });
    if (check.exitCode !== 0) {
      return candidate;
    }
  }
  throw new GitError(409, `Too many colliding branches starting with "${baseBranch}".`);
}

const repoGitLocks = new Map<string, Promise<void>>();

/** Serializes repo-level git worktree/branch mutations by canonical repo path. */
export async function withRepoGitLock<T>(realRepoPath: string, fn: () => Promise<T>): Promise<T> {
  const prev = repoGitLocks.get(realRepoPath) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.catch(() => undefined).then(() => gate);
  repoGitLocks.set(realRepoPath, chained);
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (repoGitLocks.get(realRepoPath) === chained) {
      repoGitLocks.delete(realRepoPath);
    }
  }
}

/**
 * Renames a thread's worktree branch (`git branch -m`) after validating Git/GitHub ref rules.
 */
export async function renameWorktreeBranch(opts: {
  repoPath: string;
  worktreePath: string;
  currentBranch: string;
  newBranch: string;
}): Promise<{ oldBranch: string; branch: string; renamed: boolean }> {
  const validation = validateBranchName(opts.newBranch);
  if (!validation.ok) {
    throw new GitError(400, validation.error);
  }
  const targetBranch = validation.branch;
  const oldBranch = opts.currentBranch.trim();
  if (targetBranch === oldBranch) {
    return { oldBranch, branch: targetBranch, renamed: false };
  }

  const realRepo = await fs.realpath(opts.repoPath);
  return withRepoGitLock(realRepo, async () => {
    const exists = await runGit(["show-ref", "--verify", "--quiet", `refs/heads/${targetBranch}`], {
      cwd: realRepo,
      allowFailure: true
    });
    if (exists.exitCode === 0) {
      throw new GitError(409, `Branch "${targetBranch}" already exists.`);
    }

    const realWorktree = await fs.realpath(opts.worktreePath);
    await runGit(["branch", "-m", oldBranch, targetBranch], { cwd: realWorktree });
    invalidateGitCache(realWorktree);
    invalidateGitCache(realRepo);
    return { oldBranch, branch: targetBranch, renamed: true };
  });
}

/**
 * True when `branch` has left this Mac: it tracks an upstream, or any remote has a
 * branch of the same name. A published branch is never renamed automatically (ADR 0038).
 * Errors count as published, so a broken check never leads to a rename.
 */
export async function isBranchPublished(repoPath: string, branch: string): Promise<boolean> {
  try {
    const realRepo = await fs.realpath(repoPath);
    const upstream = await runGit(["config", "--get", `branch.${branch}.remote`], {
      cwd: realRepo,
      allowFailure: true
    });
    if (upstream.exitCode === 0 && upstream.stdout.trim()) return true;
    const remotes = await runGit(["for-each-ref", "--format=%(refname)", "refs/remotes/"], {
      cwd: realRepo,
      allowFailure: true
    });
    if (remotes.exitCode !== 0) return true;
    return remotes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .some((ref) => /^refs\/remotes\/[^/]+\//.test(ref) && ref.replace(/^refs\/remotes\/[^/]+\//, "") === branch);
  } catch {
    return true;
  }
}

function validateRepoRelativePath(repoRoot: string, relPath: string): string {
  const trimmed = relPath.trim();
  if (!trimmed || path.isAbsolute(trimmed)) {
    throw new GitError(400, `Invalid relative file path: "${relPath}"`);
  }
  const resolvedRoot = path.resolve(repoRoot);
  const candidate = path.resolve(resolvedRoot, trimmed);
  if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) {
    throw new GitSecurityError(`Path traversal blocked: "${relPath}"`);
  }
  const rel = path.relative(resolvedRoot, candidate);
  if (rel === ".git" || rel.startsWith(`.git${path.sep}`) || rel === ".hub" || rel.startsWith(`.hub${path.sep}`)) {
    throw new GitSecurityError(`Protected directory cannot be modified: "${relPath}"`);
  }
  return rel.split(path.sep).join("/");
}

async function ensureGitExcludeHasHub(repoPath: string): Promise<void> {
  const res = await runGit(["rev-parse", "--git-path", "info/exclude"], {
    cwd: repoPath,
    allowFailure: true
  });
  if (res.exitCode !== 0 || !res.stdout.trim()) return;
  const excludePath = path.resolve(repoPath, res.stdout.trim());
  await fs.mkdir(path.dirname(excludePath), { recursive: true });
  let existing = "";
  try {
    existing = await fs.readFile(excludePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const lines = existing.split(/\r?\n/).map((l) => l.trim());
  if (!lines.includes(".hub/") && !lines.includes(".hub")) {
    const suffix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    await fs.writeFile(excludePath, `${existing}${suffix}.hub/\n`, "utf8");
  }
}

/**
 * Ensures an Edit-mode thread has its own isolated git worktree under
 * `.hub/worktrees/<thread-id>` on a Conventional GitHub branch (`<type>/<slug>`).
 */
export async function ensureThreadWorktree(opts: {
  repoPath: string;
  threadId: string;
  threadTitle: string;
  prompt?: string | null;
  requestedBranch?: string | null;
  /** A model-written branch (ADR 0038) to use instead of the word rules when one is made. */
  preferredBranch?: string | null;
  existingWorktreePath?: string | null;
  existingWorktreeBranch?: string | null;
}): Promise<{
  worktreePath: string;
  worktreeBranch: string;
  baseBranch: string;
  created: boolean;
  /** How a new or renamed branch got its name; absent when the branch was kept as it was. */
  branchSource?: "manual" | "model" | "derived";
}> {
  const realRepoPath = await fs.realpath(opts.repoPath);
  if (!(await isGitRepoWithHead(realRepoPath))) {
    throw new GitError(
      400,
      "Repository must be an initialized git repo with at least one commit before using isolated Edit worktrees."
    );
  }

  return withRepoGitLock(realRepoPath, async () => {
    await ensureGitExcludeHasHub(realRepoPath);

    const safeId = sanitizeThreadId(opts.threadId);
    const targetWorktreePath = path.join(realRepoPath, ".hub", "worktrees", safeId);

    let derivedBranch: string;
    if (opts.requestedBranch?.trim()) {
      const validated = validateBranchName(opts.requestedBranch);
      if (!validated.ok) {
        throw new GitError(400, validated.error);
      }
      derivedBranch = validated.branch;
    } else {
      const preferred = opts.preferredBranch?.trim() ? validateBranchName(opts.preferredBranch) : null;
      derivedBranch = preferred?.ok
        ? preferred.branch
        : deriveBranchName({
            prompt: opts.prompt,
            title: opts.threadTitle
          });
    }
    const derivedSource: "manual" | "model" | "derived" = opts.requestedBranch?.trim()
      ? "manual"
      : opts.preferredBranch?.trim() && validateBranchName(opts.preferredBranch).ok
        ? "model"
        : "derived";

    const headRes = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: realRepoPath });
    const baseBranch = headRes.stdout.trim() || "main";

    // Reuse existing worktree if present and valid
    const existingPath = opts.existingWorktreePath || targetWorktreePath;
    try {
      const stat = await fs.stat(existingPath);
      if (stat.isDirectory()) {
        const check = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], {
          cwd: existingPath,
          allowFailure: true
        });
        if (check.exitCode === 0) {
          const realExisting = await fs.realpath(existingPath);
          let activeBranch = check.stdout.trim() || opts.existingWorktreeBranch || derivedBranch;
          let renamedSource: "manual" | "model" | "derived" | undefined;
          if (
            !opts.requestedBranch &&
            isPlaceholderBranch(activeBranch) &&
            !isPlaceholderBranch(derivedBranch)
          ) {
            const uniqueTarget = await resolveUniqueBranchName(realRepoPath, derivedBranch);
            const realWorktree = await fs.realpath(realExisting);
            const exists = await runGit(["show-ref", "--verify", "--quiet", `refs/heads/${uniqueTarget}`], {
              cwd: realRepoPath,
              allowFailure: true
            });
            if (exists.exitCode !== 0) {
              await runGit(["branch", "-m", activeBranch, uniqueTarget], { cwd: realWorktree });
              activeBranch = uniqueTarget;
              renamedSource = derivedSource;
            }
          }
          return {
            worktreePath: realExisting,
            worktreeBranch: activeBranch,
            baseBranch,
            created: false,
            ...(renamedSource ? { branchSource: renamedSource } : {})
          };
        }
      }
    } catch {
      // Worktree does not exist yet
    }

    await fs.mkdir(path.dirname(targetWorktreePath), { recursive: true });
    const keepExisting =
      opts.existingWorktreeBranch &&
      (Boolean(opts.requestedBranch) ||
        !isPlaceholderBranch(opts.existingWorktreeBranch) ||
        isPlaceholderBranch(derivedBranch));

    const branchName = keepExisting
      ? opts.existingWorktreeBranch!
      : await resolveUniqueBranchName(realRepoPath, derivedBranch);

    const branchExists = await runGit(["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`], {
      cwd: realRepoPath,
      allowFailure: true
    });

    const addArgs =
      branchExists.exitCode === 0
        ? ["worktree", "add", targetWorktreePath, branchName]
        : ["worktree", "add", "-b", branchName, targetWorktreePath, "HEAD"];

    await runGit(addArgs, { cwd: realRepoPath });

    return {
      worktreePath: await fs.realpath(targetWorktreePath),
      worktreeBranch: branchName,
      baseBranch,
      created: true,
      ...(keepExisting ? {} : { branchSource: derivedSource })
    };
  });
}

/** `--numstat -z`: "add\tdel\tpath", or "add\tdel\t" then the old and the new name of a rename. */
function parseNumstat(output: string): Map<string, { additions: number; deletions: number }> {
  const map = new Map<string, { additions: number; deletions: number }>();
  const fields = output.split("\0");
  for (let i = 0; i < fields.length; i += 1) {
    const parts = fields[i]!.split("\t");
    if (parts.length < 3) continue;
    const add = Number.parseInt(parts[0]!, 10);
    const del = Number.parseInt(parts[1]!, 10);
    let filePath = parts.slice(2).join("\t");
    if (!filePath) {
      filePath = fields[i + 2] ?? "";
      i += 2;
    }
    const prev = map.get(filePath) ?? { additions: 0, deletions: 0 };
    map.set(filePath, {
      additions: prev.additions + (Number.isFinite(add) ? add : 0),
      deletions: prev.deletions + (Number.isFinite(del) ? del : 0)
    });
  }
  return map;
}

/** One changed file as Git names it: both names for a rename or copy, the new one last. */
interface NamedChange {
  code: string;
  paths: string[];
  /** A protected name on either side keeps the whole change unread. */
  hidden: boolean;
}

async function changedNames(cwd: string, revs: string[], allowFailure = false): Promise<NamedChange[]> {
  const res = await runGit(["diff", ...revs, "--name-status", "-z", "--find-renames"], { cwd, allowFailure });
  const fields = res.stdout.split("\0");
  const out: NamedChange[] = [];
  for (let i = 0; i + 1 < fields.length; ) {
    const code = fields[i++]!;
    const paths = fields.slice(i, (i += /^[RC]/.test(code) ? 2 : 1));
    out.push({ code, paths, hidden: paths.some(isProtectedPath) });
  }
  return out;
}

/** `git diff` over these names only. Git is never asked about a file left out. */
async function diffOnly(cwd: string, args: string[], groups: string[][], allowFailure = false): Promise<string> {
  let out = "";
  // Bounded command lines. A rename's two names stay in one call.
  for (let i = 0; i < groups.length; i += 400) {
    const specs = [...new Set(groups.slice(i, i + 400).flat())].map((p) => `:(top,literal)${p}`);
    out += (await runGit(["diff", ...args, "--", ...specs], { cwd, allowFailure })).stdout;
  }
  return out;
}

/** The older diff view's row for a protected file: its name and nothing else. */
const protectedBlock = (p: string) => `diff --git a/${p} b/${p}\n${PROTECTED_LABEL}\n`;

function normalizePorcelainStatus(code: string): FileChangeSummary["status"] {
  if (code.includes("?")) return "?";
  if (code.includes("U")) return "U";
  if (code.includes("A")) return "A";
  if (code.includes("D")) return "D";
  if (code.includes("R")) return "R";
  if (code.includes("C")) return "C";
  return "M";
}

const isWithin = (p: string, scope: string) => p === scope || p.startsWith(`${scope}/`);

function countUntrackedLines(buf: Buffer): number {
  if (buf.length === 0) return 0;
  // Skip binary files containing NUL bytes.
  if (buf.includes(0)) return 0;
  let lines = 1;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 10) lines += 1;
  }
  if (buf[buf.length - 1] === 10) lines -= 1;
  return lines;
}

export async function getGitStatus(
  targetDir: string,
  meta?: { worktreePath?: string | null; worktreeBranch?: string | null; bypassCache?: boolean }
): Promise<GitStatusResult> {
  const realDir = await fs.realpath(targetDir);
  if (!meta?.bypassCache) {
    const cached = gitStatusCache.get(realDir);
    if (cached && Date.now() - cached.at < GIT_STATUS_CACHE_TTL_MS) {
      return {
        ...cached.value,
        worktreePath: meta?.worktreePath ?? cached.value.worktreePath,
        worktreeBranch: meta?.worktreeBranch ?? cached.value.worktreeBranch,
        isWorktree: Boolean(meta?.worktreePath ?? cached.value.worktreePath)
      };
    }
  }

  const statusRes = await runGit(["-c", "core.quotepath=false", "status", "--porcelain=v1", "-b", "-z"], {
    cwd: realDir,
    allowFailure: true
  });
  if (statusRes.exitCode !== 0) {
    const empty: GitStatusResult = {
      branch: "none",
      clean: true,
      ahead: 0,
      behind: 0,
      worktreePath: meta?.worktreePath ?? null,
      worktreeBranch: meta?.worktreeBranch ?? null,
      isWorktree: Boolean(meta?.worktreePath),
      files: [],
      changedCount: 0,
      totalAdditions: 0,
      totalDeletions: 0
    };
    gitStatusCache.set(realDir, { at: Date.now(), value: empty });
    return empty;
  }

  const lines = statusRes.stdout.split("\0");
  const noCommitsYet = lines.some((l) => l.startsWith("## No commits yet on "));
  if (noCommitsYet) {
    const headCheck = await runGit(["rev-parse", "--verify", "HEAD"], {
      cwd: realDir,
      allowFailure: true
    });
    if (headCheck.exitCode !== 0) {
      const unborn: GitStatusResult = {
        branch: "none",
        clean: true,
        ahead: 0,
        behind: 0,
        worktreePath: meta?.worktreePath ?? null,
        worktreeBranch: meta?.worktreeBranch ?? null,
        isWorktree: Boolean(meta?.worktreePath),
        files: [],
        changedCount: 0,
        totalAdditions: 0,
        totalDeletions: 0
      };
      gitStatusCache.set(realDir, { at: Date.now(), value: unborn });
      return unborn;
    }
  }

  let branch = "HEAD";
  let ahead = 0;
  let behind = 0;
  const entries: { indexCode: string; workCode: string; relPath: string; hidden: boolean }[] = [];
  const unread: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!line) continue;
    if (line.startsWith("## ")) {
      const header = line.slice(3).trim();
      const branchPart = header.split("...")[0].trim();
      branch = branchPart.replace(/^No commits yet on\s+/i, "");
      const aheadMatch = header.match(/ahead (\d+)/);
      const behindMatch = header.match(/behind (\d+)/);
      if (aheadMatch) ahead = Number.parseInt(aheadMatch[1], 10) || 0;
      if (behindMatch) behind = Number.parseInt(behindMatch[1], 10) || 0;
      continue;
    }

    const indexCode = line[0] ?? " ";
    const workCode = line[1] ?? " ";
    const relPath = line.slice(3);
    // With -z a rename or copy is followed by the name it came from.
    const names = /[RC]/.test(line.slice(0, 2)) ? [relPath, lines[++i] ?? ""] : [relPath];
    const hidden = names.some(isProtectedPath);
    if (hidden && indexCode !== "?") unread.push(...names);
    entries.push({ indexCode, workCode, relPath, hidden });
  }

  // Git counts lines by reading files, so protected names are left out of the question.
  const excluded = unread.map((p) => `:(top,exclude,literal)${p}`);
  const [unstagedNumRes, stagedNumRes] = await Promise.all([
    runGit(["-c", "core.quotepath=false", "diff", "--numstat", "-z", "--", ...excluded], { cwd: realDir }),
    runGit(["-c", "core.quotepath=false", "diff", "--cached", "--numstat", "-z", "--", ...excluded], { cwd: realDir })
  ]);

  const unstagedStats = parseNumstat(unstagedNumRes.stdout);
  const stagedStats = parseNumstat(stagedNumRes.stdout);
  const files: FileChangeSummary[] = [];

  for (const { indexCode, workCode, relPath, hidden } of entries) {
    const untracked = indexCode === "?" && workCode === "?";
    const staged = !untracked && indexCode !== " ";
    const unstaged = !untracked && workCode !== " ";
    const st = unstagedStats.get(relPath);
    const sc = stagedStats.get(relPath);
    let additions = hidden ? 0 : (st?.additions ?? 0) + (sc?.additions ?? 0);
    const deletions = hidden ? 0 : (st?.deletions ?? 0) + (sc?.deletions ?? 0);

    if (untracked && !hidden && additions === 0) {
      try {
        const absFile = path.resolve(realDir, relPath);
        const stat = await fs.lstat(absFile);
        if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 512 * 1024) {
          additions = countUntrackedLines(await fs.readFile(absFile));
        }
      } catch {
        // Ignore unreadable untracked entries
      }
    }

    files.push({
      path: relPath,
      status: normalizePorcelainStatus(`${indexCode}${workCode}`),
      staged,
      unstaged,
      untracked,
      additions,
      deletions,
      // Zero here means "not counted", which the label says.
      ...(hidden ? { label: PROTECTED_LABEL } : {})
    });
  }

  const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
  const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);

  const result: GitStatusResult = {
    branch,
    clean: files.length === 0,
    ahead,
    behind,
    worktreePath: meta?.worktreePath ?? null,
    worktreeBranch: meta?.worktreeBranch ?? null,
    isWorktree: Boolean(meta?.worktreePath),
    files,
    changedCount: files.length,
    totalAdditions,
    totalDeletions
  };
  gitStatusCache.set(realDir, { at: Date.now(), value: result });
  return result;
}

function truncateDiff(diffText: string): { diff: string; truncated: boolean } {
  if (Buffer.byteLength(diffText, "utf8") <= MAX_DIFF_BYTES) {
    return { diff: diffText, truncated: false };
  }
  return {
    diff: `${diffText.slice(0, MAX_DIFF_BYTES)}\n\n[diff truncated at ${MAX_DIFF_BYTES} bytes]`,
    truncated: true
  };
}

export async function getHeadBranch(repoPath: string): Promise<string> {
  const res = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: repoPath,
    allowFailure: true
  });
  return res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : "HEAD";
}

export async function countAheadCommits(
  repoPath: string,
  targetBranch: string,
  sourceBranch: string
): Promise<number> {
  if (!sourceBranch || !targetBranch || sourceBranch === targetBranch) return 0;
  const res = await runGit(["rev-list", "--count", `${targetBranch}..${sourceBranch}`], {
    cwd: repoPath,
    allowFailure: true
  });
  if (res.exitCode !== 0) return 0;
  const parsed = Number.parseInt(res.stdout.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Batches ahead-commit counts across all local branches in one `git for-each-ref` call.
 * Falls back cleanly to null if the host Git version lacks `%(ahead-behind:...)`.
 */
export async function batchAheadCommits(
  repoPath: string,
  targetBranch: string
): Promise<Map<string, number> | null> {
  if (!targetBranch) return null;
  const res = await runGit(
    ["for-each-ref", `--format=%(refname:short)|%(ahead-behind:${targetBranch})`, "refs/heads/"],
    { cwd: repoPath, allowFailure: true }
  );
  if (res.exitCode !== 0) return null;
  const counts = new Map<string, number>();
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const sep = line.indexOf("|");
    if (sep <= 0) continue;
    const branch = line.slice(0, sep);
    const aheadStr = line.slice(sep + 1).trim().split(/\s+/)[0];
    const ahead = Number.parseInt(aheadStr ?? "", 10);
    if (Number.isFinite(ahead)) {
      counts.set(branch, Math.max(0, ahead));
    }
  }
  return counts;
}

/**
 * Inspects an isolated thread worktree for uncommitted files and unmerged commits ahead of `repoPath` HEAD.
 * Returns `null` when the worktree folder no longer exists on disk or is not a valid git checkout.
 */
export async function getWorktreeActivity(opts: {
  repoPath: string;
  threadId: string;
  worktreePath: string;
  worktreeBranch: string;
  targetBranch?: string;
  precomputedAheadCommits?: number;
}): Promise<ThreadWorktreeSummary | null> {
  try {
    const stat = await fs.stat(opts.worktreePath);
    if (!stat.isDirectory()) return null;
  } catch {
    return null;
  }

  const status = await getGitStatus(opts.worktreePath, {
    worktreePath: opts.worktreePath,
    worktreeBranch: opts.worktreeBranch
  });
  if (status.branch === "none") return null;

  const targetBranch = opts.targetBranch ?? (await getHeadBranch(opts.repoPath));
  const aheadCommits =
    opts.precomputedAheadCommits !== undefined
      ? opts.precomputedAheadCommits
      : await countAheadCommits(opts.repoPath, targetBranch, opts.worktreeBranch);

  return {
    threadId: opts.threadId,
    branch: status.branch && status.branch !== "HEAD" ? status.branch : opts.worktreeBranch,
    targetBranch,
    changedCount: status.changedCount,
    totalAdditions: status.totalAdditions,
    totalDeletions: status.totalDeletions,
    aheadCommits,
    ...(status.files.some((f) => f.label) ? { partial: true } : {})
  };
}

/**
 * Computes the committed diff between `targetBranch` and `sourceBranch` (`targetBranch...sourceBranch`)
 * so a returning user can inspect committed worktree changes before merging.
 */
export async function getBranchDiff(opts: {
  repoPath: string;
  targetBranch: string;
  sourceBranch: string;
  filePath?: string;
}): Promise<{ diff: string; files: FileChangeSummary[]; truncated: boolean }> {
  const realRepo = await fs.realpath(opts.repoPath);
  const safePath = opts.filePath ? validateRepoRelativePath(realRepo, opts.filePath) : undefined;
  const range = `${opts.targetBranch}...${opts.sourceBranch}`;

  const changes = await changedNames(realRepo, [range], true);
  const shown = changes.filter((c) => !c.hidden);
  // A named file narrows the text, never the list of files.
  const wanted = (c: NamedChange) => (safePath ? c.paths.filter((p) => isWithin(p, safePath)) : c.paths);
  const [numstat, body] = await Promise.all([
    diffOnly(realRepo, ["--numstat", "-z", range], shown.map((c) => c.paths), true),
    diffOnly(realRepo, [range], shown.map(wanted).filter((paths) => paths.length), true)
  ]);

  const stats = parseNumstat(numstat);
  const files: FileChangeSummary[] = changes.map((c) => {
    const filePath = c.paths.at(-1)!;
    const st = c.hidden ? undefined : stats.get(filePath);
    return {
      path: filePath,
      status: normalizePorcelainStatus(c.code),
      staged: true,
      unstaged: false,
      untracked: false,
      additions: st?.additions ?? 0,
      deletions: st?.deletions ?? 0,
      ...(c.hidden ? { label: PROTECTED_LABEL } : {})
    };
  });

  const blocks = changes.filter((c) => c.hidden && wanted(c).length).map((c) => protectedBlock(c.paths.at(-1)!));
  const { diff, truncated } = truncateDiff(blocks.join("") + body);
  return {
    diff,
    files,
    truncated
  };
}

export async function getGitDiff(
  targetDir: string,
  opts: { filePath?: string; staged?: boolean } = {}
): Promise<{ diff: string; files: FileChangeSummary[]; truncated: boolean }> {
  const realDir = await fs.realpath(targetDir);
  const status = await getGitStatus(realDir);
  const safePath = opts.filePath ? validateRepoRelativePath(realDir, opts.filePath) : undefined;

  const revs = opts.staged ? ["--cached"] : [];
  const changes = await changedNames(realDir, revs);
  const shown: string[][] = [];
  // Protected names go first, so a long diff can never cut them off.
  const blocks = new Set<string>();
  for (const change of changes) {
    const paths = safePath ? change.paths.filter((p) => isWithin(p, safePath)) : change.paths;
    if (!paths.length) continue;
    if (change.hidden) blocks.add(protectedBlock(change.paths.at(-1)!));
    else shown.push(paths);
  }

  const untrackedFiles = opts.staged ? [] : status.files.filter(
    (f) => f.untracked && (!safePath || f.path === safePath)
  );
  for (const file of untrackedFiles) {
    if (isProtectedPath(file.path)) blocks.add(protectedBlock(file.path));
  }

  let diffText = [...blocks].join("") + (await diffOnly(realDir, revs, shown));

  for (const file of untrackedFiles) {
    if (Buffer.byteLength(diffText, "utf8") >= MAX_DIFF_BYTES) break;
    if (isProtectedPath(file.path)) continue;
    const absFile = path.resolve(realDir, file.path);
    try {
      // A link is never followed: it could point at a protected file.
      if (!(await fs.lstat(absFile)).isFile()) continue;
      const content = await fs.readFile(absFile, "utf8");
      const contentLines = content.split(/\r?\n/);
      const formatted = [
        `diff --git a/${file.path} b/${file.path}`,
        "new file mode 100644",
        "--- /dev/null",
        `+++ b/${file.path}`,
        `@@ -0,0 +1,${contentLines.length} @@`,
        ...contentLines.map((l) => `+${l}`)
      ].join("\n");
      diffText = diffText ? `${diffText}\n${formatted}` : formatted;
    } catch {
      // Ignore unreadable/binary untracked file
    }
  }

  const { diff, truncated } = truncateDiff(diffText);

  return {
    diff,
    files: safePath ? status.files.filter((f) => f.path === safePath) : status.files,
    truncated
  };
}

export async function discardGitChanges(
  targetDir: string,
  opts: { guard?: () => Promise<void>; paths?: string[]; all?: boolean; includeUntracked?: boolean }
): Promise<GitStatusResult> {
  const realDir = await fs.realpath(targetDir);
  return withRepoGitLock(realDir, async () => {
    await opts.guard?.();
    const status = await getGitStatus(realDir, { bypassCache: true });

    if (opts.all) {
      await runGit(["checkout", "HEAD", "--", "."], { cwd: realDir, allowFailure: true });
      await runGit(["reset", "--mixed", "HEAD"], { cwd: realDir, allowFailure: true });
      if (opts.includeUntracked) {
        for (const file of status.files.filter((f) => f.untracked)) {
          const rel = validateRepoRelativePath(realDir, file.path);
          await fs.rm(path.resolve(realDir, rel), { recursive: true, force: true });
        }
      }
      invalidateGitCache(realDir);
      return getGitStatus(realDir, { bypassCache: true });
    }

    const paths = (opts.paths ?? []).map((p) => validateRepoRelativePath(realDir, p));
    if (paths.length === 0) {
      throw new GitError(400, "paths array or all=true is required");
    }

    const untrackedSet = new Set(status.files.filter((f) => f.untracked).map((f) => f.path));
    const trackedPaths: string[] = [];
    const untrackedPaths: string[] = [];

    for (const rel of paths) {
      if (untrackedSet.has(rel)) {
        untrackedPaths.push(rel);
      } else {
        trackedPaths.push(rel);
      }
    }

    if (trackedPaths.length > 0) {
      await runGit(["reset", "HEAD", "--", ...trackedPaths], { cwd: realDir, allowFailure: true });
      await runGit(["checkout", "HEAD", "--", ...trackedPaths], { cwd: realDir });
    }

    if (untrackedPaths.length > 0) {
      if (!opts.includeUntracked) {
        throw new GitError(400, "Pass includeUntracked=true to delete untracked files");
      }
      for (const rel of untrackedPaths) {
        await fs.rm(path.resolve(realDir, rel), { recursive: true, force: true });
      }
    }

    invalidateGitCache(realDir);
    return getGitStatus(realDir, { bypassCache: true });
  });
}

export type HunkAction = "stage" | "unstage" | "revert";

/** One file's diff split into its header and hunks (text, header line included). */
export function splitFileDiff(diff: string): { header: string[]; hunks: string[][] } {
  const header: string[] = [];
  const hunks: string[][] = [];
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) {
    if (line.startsWith("@@")) hunks.push([line]);
    else if (hunks.length) hunks.at(-1)!.push(line);
    else header.push(line);
  }
  return { header, hunks };
}

export async function gitApplyPatch(realDir: string, patch: string, args: string[]): Promise<void> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "luka-hub-hunk-"));
  const file = path.join(tmp, "hunk.patch");
  try {
    await fs.writeFile(file, patch.endsWith("\n") ? patch : `${patch}\n`, "utf8");
    const res = await runGit(["apply", ...args, file], { cwd: realDir, allowFailure: true });
    if (res.exitCode !== 0) {
      throw new GitError(409, `git apply failed: ${res.stderr.trim() || "the patch does not apply"}`);
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/**
 * Stage, unstage or revert one hunk (ADR 0048 D4). The server reads the file's diff itself and
 * finds the hunk by index and header, so a stale view can't apply the wrong change: a mismatch
 * is a 409. Revert applies the working-tree hunk in reverse, which is what `git checkout -p`
 * does for that hunk. Returns the patch it applied, so Revert can be undone.
 */
export async function applyGitHunk(
  targetDir: string,
  opts: { filePath: string; hunkIndex: number; hunkHeader: string; action: HunkAction }
): Promise<{ status: GitStatusResult; patch: string }> {
  const realDir = await fs.realpath(targetDir);
  const rel = validateRepoRelativePath(realDir, opts.filePath);
  return withRepoGitLock(realDir, async () => {
    const fromIndex = opts.action === "unstage";
    const diff = await runGit(
      ["-c", "core.quotepath=false", "diff", ...(fromIndex ? ["--cached"] : []), "--", rel],
      { cwd: realDir }
    );
    const { header, hunks } = splitFileDiff(diff.stdout);
    const hunk = hunks[opts.hunkIndex];
    if (!header.length || !hunk || hunk[0] !== opts.hunkHeader) {
      throw new GitError(409, "The diff changed since it was shown. Reload and try again.");
    }
    const patch = [...header, ...hunk].join("\n");
    if (opts.action === "stage") await gitApplyPatch(realDir, patch, ["--cached"]);
    else if (opts.action === "unstage") await gitApplyPatch(realDir, patch, ["--cached", "-R"]);
    else await gitApplyPatch(realDir, patch, ["-R"]);
    invalidateGitCache(realDir);
    return { status: await getGitStatus(realDir, { bypassCache: true }), patch };
  });
}

/**
 * Undo a hunk revert: apply its patch forward to the working tree. Only a patch that touches
 * `filePath` and nothing else is accepted.
 */
export async function reapplyGitPatch(
  targetDir: string,
  opts: { filePath: string; patch: string }
): Promise<GitStatusResult> {
  const realDir = await fs.realpath(targetDir);
  const rel = validateRepoRelativePath(realDir, opts.filePath);
  const lines = opts.patch.split("\n");
  const named = lines.filter((l) => /^(diff --git |--- |\+\+\+ |rename |copy )/.test(l));
  const ok =
    named.length > 0 &&
    named.every(
      (l) =>
        l === `diff --git a/${rel} b/${rel}` ||
        l === `--- a/${rel}` ||
        l === `+++ b/${rel}` ||
        l === "--- /dev/null" ||
        l === "+++ /dev/null"
    ) &&
    lines.filter((l) => l.startsWith("diff --git ")).length === 1;
  if (!ok) throw new GitError(400, "The patch must change only the named file.");
  return withRepoGitLock(realDir, async () => {
    await gitApplyPatch(realDir, opts.patch, []);
    invalidateGitCache(realDir);
    return getGitStatus(realDir, { bypassCache: true });
  });
}

export async function commitGitChanges(
  targetDir: string,
  opts: {
    guard?: () => Promise<void>;
    message: string;
    paths?: string[];
    all?: boolean;
    personalGitName?: string;
    personalGitEmail?: string;
  }
): Promise<{ sha: string; branch: string; message: string; summary: string }> {
  const realDir = await fs.realpath(targetDir);
  return withRepoGitLock(realDir, async () => {
    await opts.guard?.();
    const message = opts.message.trim();
    if (!message) {
      throw new GitError(400, "Commit message is required");
    }

    const identity = await assertPersonalGitIdentity(realDir, {
      name: opts.personalGitName,
      email: opts.personalGitEmail
    });

    if (opts.paths && opts.paths.length > 0) {
      const safePaths = opts.paths.map((p) => validateRepoRelativePath(realDir, p));
      await runGit(["add", "--", ...safePaths], { cwd: realDir });
    } else {
      await runGit(["add", opts.all === false ? "-u" : "-A"], { cwd: realDir });
    }

    const stagedDiff = await runGit(["diff", "--cached", "--quiet"], {
      cwd: realDir,
      allowFailure: true
    });
    if (stagedDiff.exitCode === 0) {
      throw new GitError(400, "Nothing staged to commit");
    }

    const commitRes = await runGit(
      ["-c", `user.name=${identity.name}`, "-c", `user.email=${identity.email}`, "commit", "-m", message],
      { cwd: realDir }
    );
    invalidateGitCache(realDir);

    const [shaRes, branchRes] = await Promise.all([
      runGit(["rev-parse", "--short", "HEAD"], { cwd: realDir }),
      runGit(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: realDir })
    ]);

    return {
      sha: shaRes.stdout.trim(),
      branch: branchRes.stdout.trim(),
      message,
      summary: commitRes.stdout.trim()
    };
  });
}

export async function mergeThreadWorktreeToMain(opts: {
  repoPath: string;
  worktreePath: string;
  worktreeBranch: string;
  message?: string;
  cleanupWorktree?: boolean;
  personalGitName?: string;
  personalGitEmail?: string;
  /** What the person reviewed and confirmed: refused, with nothing merged, when either changed. */
  expected?: { head: string; targetBranch: string };
}): Promise<{
  merged: boolean;
  targetBranch: string;
  sourceBranch: string;
  mergeSha: string;
  cleanedUp: boolean;
}> {
  const realRepo = await fs.realpath(opts.repoPath);
  const realWorktree = await fs.realpath(opts.worktreePath);

  return withRepoGitLock(realRepo, async () => {
    const wtStatus = await getGitStatus(realWorktree);
    if (!wtStatus.clean) {
      throw new GitError(
        400,
        "Worktree has uncommitted changes. Commit or discard changes in the worktree before merging."
      );
    }

    const mainStatus = await getGitStatus(realRepo);
    if (!mainStatus.clean) {
      throw new GitError(
        409,
        "Main working tree has uncommitted changes. Clean or commit them before merging."
      );
    }

    if (opts.expected) await assertReviewedMerge(realRepo, opts.worktreeBranch, mainStatus.branch, opts.expected);

    const identity = await assertPersonalGitIdentity(realRepo, {
      name: opts.personalGitName,
      email: opts.personalGitEmail
    });

    const mergeMsg =
      opts.message?.trim() || `Merge ${opts.worktreeBranch} into ${mainStatus.branch}`;

    const mergeRes = await runGit(
      [
        "-c",
        `user.name=${identity.name}`,
        "-c",
        `user.email=${identity.email}`,
        "merge",
        "--no-ff",
        opts.worktreeBranch,
        "-m",
        mergeMsg
      ],
      { cwd: realRepo, allowFailure: true }
    );

    if (mergeRes.exitCode !== 0) {
      await runGit(["merge", "--abort"], { cwd: realRepo, allowFailure: true });
      throw new GitError(
        409,
        `Merge conflict merging ${opts.worktreeBranch} into ${mainStatus.branch}; aborted cleanly.`
      );
    }

    const shaRes = await runGit(["rev-parse", "--short", "HEAD"], { cwd: realRepo });
    let cleanedUp = false;
    if (opts.cleanupWorktree !== false) {
      await runGit(["worktree", "remove", "--force", realWorktree], {
        cwd: realRepo,
        allowFailure: true
      });
      await runGit(["branch", "-d", opts.worktreeBranch], { cwd: realRepo, allowFailure: true });
      cleanedUp = true;
    }
    invalidateGitCache(realWorktree);
    invalidateGitCache(realRepo);

    return {
      merged: true,
      targetBranch: mainStatus.branch,
      sourceBranch: opts.worktreeBranch,
      mergeSha: shaRes.stdout.trim(),
      cleanedUp
    };
  });
}

/** A confirmed merge goes into the branch it named, with exactly the head that was reviewed, once. */
async function assertReviewedMerge(repo: string, source: string, target: string, expected: { head: string; targetBranch: string }) {
  if (!/^[0-9a-f]{40}$/i.test(expected.head) || !expected.targetBranch) {
    throw new GitError(400, "A reviewed merge names the head and target branch it confirmed.");
  }
  if (target !== expected.targetBranch) {
    throw new GitError(409, `The main folder is on ${target || "a detached HEAD"}, not ${expected.targetBranch}. Nothing was merged.`);
  }
  const head = await runGit(["rev-parse", "--verify", "--quiet", `refs/heads/${source}^{commit}`], { cwd: repo, allowFailure: true });
  if (head.exitCode !== 0 || head.stdout.trim().toLowerCase() !== expected.head.toLowerCase()) {
    throw new GitError(409, `${source} changed since you reviewed it. Reload Changes. Nothing was merged.`);
  }
  const merged = await runGit(["merge-base", "--is-ancestor", expected.head, "HEAD"], { cwd: repo, allowFailure: true });
  if (merged.exitCode === 0) throw new GitError(409, `${source} is already in ${target}. Nothing was merged.`);
}

function isAllowedMarkdownBrainFile(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!norm.toLowerCase().endsWith(".md")) return false;
  if (norm === ".env" || norm.startsWith(".env.") || norm.startsWith(".hub/") || norm.includes(".sqlite")) {
    return false;
  }
  return true;
}

export function isRemoteAllowedForGithubUser(
  remoteUrl: string,
  expectedGithubUser: string
): boolean {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return false;

  // Local filesystem / file:// bare remotes (used in local tests or local backups)
  if (trimmed.startsWith("file://") || trimmed.startsWith("/") || trimmed.startsWith("./")) {
    return true;
  }

  const githubHttps = trimmed.match(/^https?:\/\/github\.com\/([^/]+)\//i);
  if (githubHttps) {
    return githubHttps[1].toLowerCase() === expectedGithubUser.toLowerCase();
  }

  const githubSsh = trimmed.match(/^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\//i);
  if (githubSsh) {
    return githubSsh[1].toLowerCase() === expectedGithubUser.toLowerCase();
  }

  // Non-GitHub remotes are not allowed for personal Brain sync
  return false;
}

export async function getBrainSyncStatus(
  brainDir: string,
  opts: { expectedGithubUser?: string } = {}
): Promise<BrainSyncStatus> {
  const realBrainDir = await fs.realpath(brainDir);
  const expectedUser = opts.expectedGithubUser || "kljajic-luka";

  const inside = await runGit(["rev-parse", "--is-inside-work-tree"], {
    cwd: realBrainDir,
    allowFailure: true
  });
  if (inside.exitCode !== 0 || inside.stdout.trim() !== "true") {
    return {
      brainDir: realBrainDir,
      isGitRepo: false,
      branch: "none",
      remoteConfigured: false,
      remoteName: null,
      remoteUrl: null,
      remoteOwnerAllowed: false,
      ahead: 0,
      behind: 0,
      markdownChanges: [],
      blockedNonMarkdown: [],
      clean: true
    };
  }

  const remoteRes = await runGit(["remote", "get-url", "origin"], {
    cwd: realBrainDir,
    allowFailure: true
  });
  const remoteUrl = remoteRes.exitCode === 0 ? remoteRes.stdout.trim() : null;
  const remoteConfigured = Boolean(remoteUrl);
  const remoteOwnerAllowed = remoteUrl
    ? isRemoteAllowedForGithubUser(remoteUrl, expectedUser)
    : false;

  const hasHead = await isGitRepoWithHead(realBrainDir);
  if (!hasHead) {
    return {
      brainDir: realBrainDir,
      isGitRepo: true,
      branch: "main",
      remoteConfigured,
      remoteName: remoteConfigured ? "origin" : null,
      remoteUrl,
      remoteOwnerAllowed,
      ahead: 0,
      behind: 0,
      markdownChanges: [],
      blockedNonMarkdown: [],
      clean: true
    };
  }

  const status = await getGitStatus(realBrainDir);
  const markdownChanges: FileChangeSummary[] = [];
  const blockedNonMarkdown: string[] = [];

  for (const file of status.files) {
    if (isAllowedMarkdownBrainFile(file.path)) {
      markdownChanges.push(file);
    } else if (file.path !== ".gitignore") {
      blockedNonMarkdown.push(file.path);
    }
  }

  return {
    brainDir: realBrainDir,
    isGitRepo: true,
    branch: status.branch,
    remoteConfigured,
    remoteName: remoteConfigured ? "origin" : null,
    remoteUrl,
    remoteOwnerAllowed,
    ahead: status.ahead,
    behind: status.behind,
    markdownChanges,
    blockedNonMarkdown,
    clean: markdownChanges.length === 0
  };
}

/**
 * Manual, Markdown-only GitHub sync for `BRAIN_DIR` (`~/luka-brain`).
 * Never commits SQLite, `.env`, or non-Markdown secrets; never auto-creates remotes;
 * never pushes unless `confirmPush: true`.
 */
export async function syncGlobalBrain(
  brainDir: string,
  opts: {
    action: "status" | "pull" | "push" | "sync";
    commitMessage?: string;
    confirmPush?: boolean;
    expectedGithubUser?: string;
    personalGitName?: string;
    personalGitEmail?: string;
  }
): Promise<BrainSyncResult> {
  const expectedUser = opts.expectedGithubUser || "kljajic-luka";
  const statusBefore = await getBrainSyncStatus(brainDir, { expectedGithubUser: expectedUser });

  if (opts.action === "status") {
    return {
      action: "status",
      pulled: false,
      committed: false,
      pushed: false,
      status: statusBefore
    };
  }

  if (!statusBefore.isGitRepo) {
    throw new GitError(
      400,
      `Global Brain directory (${statusBefore.brainDir}) is not initialized as a git repository.`
    );
  }

  if (statusBefore.remoteConfigured && !statusBefore.remoteOwnerAllowed) {
    throw new GitSecurityError(
      `Global Brain origin remote (${statusBefore.remoteUrl}) does not belong to personal user "${expectedUser}".`
    );
  }

  return withRepoGitLock(statusBefore.brainDir, async () => {
    let pulled = false;
    let committed = false;
    let commitSha: string | undefined;
    let pushed = false;
    let pushSkippedReason: string | undefined;

    if ((opts.action === "pull" || opts.action === "sync") && statusBefore.remoteConfigured) {
      const branch = statusBefore.branch || "main";
      const lsRemote = await runGit(["ls-remote", "--heads", "origin", branch], {
        cwd: statusBefore.brainDir,
        allowFailure: true
      });
      if (lsRemote.exitCode === 0 && lsRemote.stdout.trim()) {
        await runGit(["pull", "--ff-only", "origin", branch], { cwd: statusBefore.brainDir });
        pulled = true;
      }
    }

    if (opts.action === "push" || opts.action === "sync") {
      const midStatus = await getBrainSyncStatus(statusBefore.brainDir, {
        expectedGithubUser: expectedUser
      });
      if (midStatus.markdownChanges.length > 0) {
        const identity = await assertPersonalGitIdentity(statusBefore.brainDir, {
          name: opts.personalGitName,
          email: opts.personalGitEmail
        });
        const mdPaths = midStatus.markdownChanges.map((f) => f.path);
        await runGit(["add", "--", ...mdPaths], { cwd: statusBefore.brainDir });
        const msg =
          opts.commitMessage?.trim() ||
          `brain: sync ${mdPaths.length} markdown file(s) (${new Date().toISOString().slice(0, 10)})`;
        await runGit(
          ["-c", `user.name=${identity.name}`, "-c", `user.email=${identity.email}`, "commit", "-m", msg],
          { cwd: statusBefore.brainDir }
        );
        const shaRes = await runGit(["rev-parse", "--short", "HEAD"], {
          cwd: statusBefore.brainDir
        });
        commitSha = shaRes.stdout.trim();
        committed = true;
      }

      if (!statusBefore.remoteConfigured) {
        pushSkippedReason =
          "No origin remote configured in BRAIN_DIR (create kljajic-luka/luka-brain manually when ready).";
      } else if (!opts.confirmPush) {
        pushSkippedReason = "Push requires explicit user confirmation (confirmPush: true).";
      } else {
        const branch = statusBefore.branch || "main";
        await runGit(["push", "origin", branch], { cwd: statusBefore.brainDir });
        pushed = true;
      }
    }

    invalidateGitCache(statusBefore.brainDir);
    const finalStatus = await getBrainSyncStatus(statusBefore.brainDir, {
      expectedGithubUser: expectedUser
    });

    return {
      action: opts.action,
      pulled,
      committed,
      commitSha,
      pushed,
      pushSkippedReason,
      status: finalStatus
    };
  });
}

/**
 * Commits a single hub-managed file (such as `STATE.md` after kickoff) when the repo is a clean
 * local repo with no configured remotes, and fast-forwards an idle worktree if it is clean.
 */
export async function commitLocalFileIfClean(opts: {
  repoPath: string;
  relPath: string;
  commitMessage: string;
  worktreePath?: string | null;
  personalGitName?: string;
  personalGitEmail?: string;
  /** Hold the worktree's writer slot while it is fast-forwarded (ADR 0058, slice 3). */
  inWorktree?: (dir: string, fn: () => Promise<void>) => Promise<void>;
}): Promise<boolean> {
  const realRepo = await fs.realpath(opts.repoPath);
  return withRepoGitLock(realRepo, async () => {
    if (!(await isGitRepoWithHead(realRepo))) return false;
    const remotes = await runGit(["remote"], { cwd: realRepo, allowFailure: true });
    if (remotes.exitCode !== 0 || remotes.stdout.trim() !== "") return false;

    const status = await getGitStatus(realRepo, { bypassCache: true });
    const safeRel = validateRepoRelativePath(realRepo, opts.relPath);
    if (status.files.length !== 1 || status.files[0]?.path !== safeRel) {
      return false;
    }

    const identity = await assertPersonalGitIdentity(realRepo, {
      name: opts.personalGitName,
      email: opts.personalGitEmail
    });
    await runGit(["add", "--", safeRel], { cwd: realRepo });
    await runGit(
      [
        "-c",
        `user.name=${identity.name}`,
        "-c",
        `user.email=${identity.email}`,
        "commit",
        "-q",
        "-m",
        opts.commitMessage
      ],
      { cwd: realRepo }
    );
    invalidateGitCache(realRepo);

    if (opts.worktreePath && status.branch && status.branch !== "HEAD") {
      try {
        const realWt = await fs.realpath(opts.worktreePath);
        const forward = async () => {
          if (!(await isGitRepoWithHead(realWt))) return;
          const wtStatus = await getGitStatus(realWt, { bypassCache: true });
          if (wtStatus.clean) {
            await runGit(["merge", "--ff-only", status.branch!], {
              cwd: realWt,
              allowFailure: true
            });
          }
        };
        await (opts.inWorktree ? opts.inWorktree(realWt, forward) : forward());
      } catch {
        // Best-effort sync for an idle worktree.
      }
    }

    return true;
  });
}
