import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HubDatabase, WorkspaceRecord } from "./db.js";

export class WorkspaceSecurityError extends Error {
  readonly status = 403;

  constructor(message: string) {
    super(message);
    this.name = "WorkspaceSecurityError";
  }
}

export interface DiscoveredRepo {
  name: string;
  path: string;
  registered: boolean;
  workspaceId?: string;
}

export interface RegisterWorkspaceInput {
  name?: string;
  path: string;
  defaultAgent?: string;
}

export interface WorkspaceRegistryOptions {
  db: HubDatabase;
  brainDir: string;
  projectsRoot: string;
  extraAllowedRoots?: string[];
  /**
   * Exact repository paths allowed outside PROJECTS_ROOT (HUB_WORKSPACE_ROOTS).
   * Each one is allowed (with its subfolders) and offered for registration.
   */
  workspaceRepos?: string[];
  /**
   * The Scratch project's folder (ADR 0048 B4): projectless threads for brainstorming, Ask
   * mode only, never the Global Brain or a repo. Without it there is no Scratch project.
   */
  scratchDir?: string;
}

export const SCRATCH_WORKSPACE_ID = "scratch";

/**
 * Expands leading `~` or `~/` to the current user's home directory.
 */
export function expandHome(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith(`~${path.sep}`)) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function resolveRealOrNearest(targetPath: string): string {
  const resolved = path.resolve(expandHome(targetPath));
  const pending: string[] = [];
  let cursor = resolved;

  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return resolved;
    }
    pending.unshift(path.basename(cursor));
    cursor = parent;
  }

  const realBase = fs.realpathSync(cursor);
  return pending.length > 0 ? path.join(realBase, ...pending) : realBase;
}

/**
 * Checks whether `candidatePath` resides inside (or equals) `rootPath`,
 * resolving existing symlinks so traversal and symlink escapes cannot bypass the allowlist.
 */
export function isPathWithinRoot(candidatePath: string, rootPath: string): boolean {
  const resolvedCandidate = resolveRealOrNearest(candidatePath);
  const resolvedRoot = resolveRealOrNearest(rootPath);
  return (
    resolvedCandidate === resolvedRoot ||
    resolvedCandidate.startsWith(resolvedRoot + path.sep)
  );
}

function slugifyId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "repo";
}

/**
 * Manages registered personal workspaces and enforces the personal directory allowlist.
 */
export class WorkspaceRegistry {
  private readonly db: HubDatabase;
  readonly brainDir: string;
  readonly projectsRoot: string;
  private readonly allowedRoots: string[];
  private readonly workspaceRepos: string[];
  readonly scratchDir: string | null;

  constructor(options: WorkspaceRegistryOptions) {
    this.db = options.db;
    this.scratchDir = options.scratchDir ? resolveRealOrNearest(options.scratchDir) : null;
    this.brainDir = resolveRealOrNearest(options.brainDir);
    this.projectsRoot = resolveRealOrNearest(options.projectsRoot);
    this.workspaceRepos = (options.workspaceRepos ?? []).map((r) => resolveRealOrNearest(r));
    this.allowedRoots = [
      this.projectsRoot,
      ...(options.extraAllowedRoots ?? []).map((r) => resolveRealOrNearest(r)),
      ...this.workspaceRepos
    ];
  }

  ensureGlobalWorkspace(): WorkspaceRecord {
    const existing = this.db.getWorkspace("global");
    if (existing && existing.path === this.brainDir) {
      return existing;
    }
    return this.db.upsertWorkspace({
      id: "global",
      name: "Global Brain",
      path: this.brainDir,
      kind: "brain",
      defaultAgent: "claude"
    });
  }

  /** The built-in Scratch project, created with its folder on first use (ADR 0048 B4). */
  ensureScratchWorkspace(): WorkspaceRecord | null {
    if (!this.scratchDir) return null;
    const existing = this.db.getWorkspace(SCRATCH_WORKSPACE_ID);
    if (existing && existing.kind === "scratch" && existing.path === this.scratchDir) return existing;
    if (existing && existing.kind !== "scratch") return null;
    fs.mkdirSync(this.scratchDir, { recursive: true });
    return this.db.upsertWorkspace({
      id: SCRATCH_WORKSPACE_ID,
      name: "Scratch",
      path: this.scratchDir,
      kind: "scratch",
      defaultAgent: "claude"
    });
  }

  listWorkspaces(): WorkspaceRecord[] {
    this.ensureGlobalWorkspace();
    return this.db.listWorkspaces();
  }

  getWorkspace(id: string): WorkspaceRecord | null {
    this.ensureGlobalWorkspace();
    return this.db.getWorkspace(id);
  }

  discoverRepos(): DiscoveredRepo[] {
    const existingByPath = new Map(
      this.listWorkspaces().map((w) => [resolveRealOrNearest(w.path), w])
    );
    const discovered: DiscoveredRepo[] = [];
    const seen = new Set<string>();
    const add = (name: string, realPath: string) => {
      if (seen.has(realPath)) return;
      seen.add(realPath);
      const match = existingByPath.get(realPath);
      discovered.push({
        name,
        path: realPath,
        registered: Boolean(match),
        workspaceId: match?.id
      });
    };

    for (const repo of this.workspaceRepos) {
      try {
        if (!fs.statSync(repo).isDirectory()) continue;
      } catch {
        continue;
      }
      if (!fs.existsSync(path.join(repo, ".git"))) continue;
      add(path.basename(repo), repo);
    }

    const entries = fs.existsSync(this.projectsRoot)
      ? fs.readdirSync(this.projectsRoot, { withFileTypes: true })
      : [];

    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(".")) continue;

      const candidate = path.join(this.projectsRoot, entry.name);
      if (!isPathWithinRoot(candidate, this.projectsRoot)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(candidate);
      } catch {
        continue;
      }
      if (!stat.isDirectory()) continue;

      const gitPath = path.join(candidate, ".git");
      if (!fs.existsSync(gitPath)) continue;

      add(entry.name, resolveRealOrNearest(candidate));
    }

    return discovered.sort((a, b) => a.name.localeCompare(b.name));
  }

  registerWorkspace(input: RegisterWorkspaceInput): WorkspaceRecord {
    const expanded = expandHome(input.path);
    const resolved = resolveRealOrNearest(expanded);

    const allowed = this.allowedRoots.some((root) => isPathWithinRoot(resolved, root));
    if (!allowed) {
      throw new WorkspaceSecurityError(
        `Path "${input.path}" is outside allowed personal workspace roots`
      );
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      throw new Error(`Workspace directory does not exist: ${resolved}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`Workspace path is not a directory: ${resolved}`);
    }

    const existing = this.listWorkspaces().find(
      (w) => resolveRealOrNearest(w.path) === resolved
    );
    if (existing) {
      return existing;
    }

    const displayName = input.name?.trim() || path.basename(resolved);
    const baseSlug = slugifyId(displayName);
    let id = baseSlug === "global" ? "repo-global" : baseSlug;
    let suffix = 2;
    while (this.db.getWorkspace(id)) {
      id = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    return this.db.upsertWorkspace({
      id,
      name: displayName,
      path: resolved,
      kind: "repo",
      defaultAgent: input.defaultAgent || "antigravity"
    });
  }

  removeWorkspace(id: string): boolean {
    if (id === "global") {
      throw new Error("Cannot remove the global workspace");
    }
    if (id === SCRATCH_WORKSPACE_ID && this.db.getWorkspace(id)?.kind === "scratch") {
      throw new Error("Cannot remove the Scratch project");
    }
    return this.db.deleteWorkspace(id);
  }

  /**
   * Verifies that a workspace record's path still satisfies the personal-only allowlist.
   */
  assertWorkspaceAllowed(workspace: WorkspaceRecord): string {
    const resolved = resolveRealOrNearest(workspace.path);
    if (workspace.kind === "brain") {
      if (workspace.id !== "global" || !isPathWithinRoot(resolved, this.brainDir)) {
        throw new WorkspaceSecurityError(
          `Brain workspace "${workspace.id}" path is outside BRAIN_DIR`
        );
      }
      return resolved;
    }
    if (workspace.kind === "scratch") {
      if (workspace.id !== SCRATCH_WORKSPACE_ID || !this.scratchDir || resolved !== this.scratchDir) {
        throw new WorkspaceSecurityError(`Scratch workspace "${workspace.id}" is not the hub's scratch folder`);
      }
      fs.mkdirSync(resolved, { recursive: true });
      return resolved;
    }

    const allowed = this.allowedRoots.some((root) => isPathWithinRoot(resolved, root));
    if (!allowed) {
      throw new WorkspaceSecurityError(
        `Workspace "${workspace.id}" path "${workspace.path}" is outside allowed personal workspace roots`
      );
    }
    return resolved;
  }
}
