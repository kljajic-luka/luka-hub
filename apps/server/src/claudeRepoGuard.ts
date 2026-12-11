/**
 * Per-repo allowlist for the hooks and MCP servers a repo defines for Claude Code (ADR 0051
 * A04). A hub turn runs only what Luka allowed; anything new stays off until he picks
 * Allow or Block once on the card. Decisions are kept per main repo, so every thread
 * worktree of a repo shares them, and a hook whose command changes is asked about again.
 */
import fs from "node:fs";
import path from "node:path";
import type { RepoExtension } from "@luka-ai-hub/core";

export type RepoGuardDecision = "allow" | "block";

interface RepoEntry {
  allow: Record<string, RepoExtension>;
  block: Record<string, RepoExtension>;
  pending: Record<string, RepoExtension>;
}

interface GuardFile {
  repos: Record<string, RepoEntry>;
}

export interface PendingRepoExtensions {
  repo: string;
  repoName: string;
  items: RepoExtension[];
}

/**
 * The main repo a folder belongs to. A git worktree's `.git` is a file pointing at
 * `<main>/.git/worktrees/<id>`; the main checkout's `.git` is a folder.
 */
export function mainRepoRoot(cwd: string): string {
  let dir = path.resolve(cwd);
  for (;;) {
    const dotGit = path.join(dir, ".git");
    try {
      const stat = fs.statSync(dotGit);
      if (stat.isDirectory()) return dir;
      const pointer = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, "utf8"))?.[1]?.trim();
      if (pointer) {
        const gitDir = path.resolve(dir, pointer);
        const marker = `${path.sep}.git${path.sep}worktrees${path.sep}`;
        const at = gitDir.indexOf(marker);
        if (at >= 0) return gitDir.slice(0, at);
      }
      return dir;
    } catch {
      // Not here; look one folder up.
    }
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(cwd);
    dir = parent;
  }
}

export class ClaudeRepoGuard {
  private readonly file: string;
  private readonly trusted: Set<string>;
  private data: GuardFile;

  /** `trustedRepos` run every hook and server they define (the hub's own repo and MaliRitam). */
  constructor(opts: { file: string; trustedRepos: readonly string[] }) {
    this.file = opts.file;
    this.trusted = new Set(opts.trustedRepos.map((r) => path.resolve(r)));
    this.data = this.load();
  }

  private load(): GuardFile {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<GuardFile>;
      return { repos: raw.repos && typeof raw.repos === "object" ? raw.repos : {} };
    } catch {
      return { repos: {} };
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, this.file);
  }

  private entry(repo: string): RepoEntry {
    const e = (this.data.repos[repo] ??= { allow: {}, block: {}, pending: {} });
    e.allow ??= {};
    e.block ??= {};
    e.pending ??= {};
    return e;
  }

  isTrusted(repo: string): boolean {
    return this.trusted.has(path.resolve(repo));
  }

  /**
   * The extensions to turn off for a turn in `cwd`: blocked ones and ones not decided yet.
   * Undecided ones are remembered so the card can ask about them.
   */
  decide(cwd: string, extensions: readonly RepoExtension[]): RepoExtension[] {
    if (extensions.length === 0) return [];
    const repo = mainRepoRoot(cwd);
    if (this.isTrusted(repo)) return [];
    const e = this.entry(repo);
    const off: RepoExtension[] = [];
    let changed = false;
    for (const ext of extensions) {
      if (e.allow[ext.id]) continue;
      off.push(ext);
      if (!e.block[ext.id] && !e.pending[ext.id]) {
        e.pending[ext.id] = ext;
        changed = true;
      }
    }
    if (changed) this.save();
    return off;
  }

  pending(): PendingRepoExtensions[] {
    return Object.entries(this.data.repos)
      .map(([repo, e]) => ({ repo, repoName: path.basename(repo), items: Object.values(e.pending ?? {}) }))
      .filter((p) => p.items.length > 0);
  }

  /** Allow or block the given pending items of a repo (all of them when `ids` is empty). */
  setDecision(repo: string, decision: RepoGuardDecision, ids?: readonly string[]): number {
    const e = this.data.repos[path.resolve(repo)];
    if (!e) return 0;
    const chosen = Object.values(e.pending ?? {}).filter((x) => !ids?.length || ids.includes(x.id));
    for (const ext of chosen) {
      delete e.pending[ext.id];
      delete (decision === "allow" ? e.block : e.allow)[ext.id];
      (decision === "allow" ? e.allow : e.block)[ext.id] = ext;
    }
    if (chosen.length > 0) this.save();
    return chosen.length;
  }
}
