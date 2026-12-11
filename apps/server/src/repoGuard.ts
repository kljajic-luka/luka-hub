/**
 * The repo preflight's memory (ADR 0051 decision 4): which hooks and `.mcp.json` servers Luka
 * allowed or blocked in each repo. Anything never decided stays off for hub turns and is shown
 * to him once as a card. The hub's own repo and MaliRitam start allowed.
 *
 * Kept in `.hub/repo-guard.json`, keyed by the repo's main checkout, so a thread worktree
 * shares its repo's decisions.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  claudeRepoGuardFlags,
  readClaudeRepoGuardItems,
  type ClaudeRepoGuardFlags,
  type ClaudeRepoGuardItem
} from "@luka-ai-hub/core";

export type RepoGuardDecision = "allow" | "block";

interface RepoEntry {
  decisions: Record<string, { decision: RepoGuardDecision; at: string; name: string }>;
  /** Items already shown on a card, so each is asked once. */
  asked: Record<string, string>;
}

interface RepoGuardFile {
  version: 1;
  repos: Record<string, RepoEntry>;
}

export interface RepoGuardItemView extends ClaudeRepoGuardItem {
  state: RepoGuardDecision | "pending";
}

/** What the hub shows on the card in a thread. */
export interface RepoGuardCard {
  repoRoot: string;
  repoName: string;
  items: ClaudeRepoGuardItem[];
}

export interface RepoGuardTurn {
  flags: ClaudeRepoGuardFlags;
  /** Items to ask about now (not decided and not asked before). */
  ask?: RepoGuardCard;
}

/** The main checkout of the repo holding `cwd` (a worktree maps to its repo). */
export function repoRootOf(cwd: string): string {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd,
      encoding: "utf8",
      timeout: 3_000,
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    if (common && path.basename(common) === ".git") return path.dirname(common);
  } catch {
    // Not a git repo: the folder itself is the unit.
  }
  return path.resolve(cwd);
}

export class RepoGuardStore {
  private readonly file: string;
  private readonly trusted: Set<string>;
  private data: RepoGuardFile;
  private onAsk?: (threadId: string, card: RepoGuardCard) => void;

  constructor(opts: { file: string; trustedRoots: readonly string[] }) {
    this.file = opts.file;
    this.trusted = new Set(opts.trustedRoots.map((r) => path.resolve(r)));
    this.data = this.load();
  }

  private load(): RepoGuardFile {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as RepoGuardFile;
      if (parsed?.version === 1 && parsed.repos && typeof parsed.repos === "object") return parsed;
    } catch {
      // Missing or unreadable: start empty (everything undecided stays off).
    }
    return { version: 1, repos: {} };
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
    fs.renameSync(tmp, this.file);
  }

  private entry(repoRoot: string): RepoEntry {
    return (this.data.repos[repoRoot] ??= { decisions: {}, asked: {} });
  }

  /** Receives each new card; the server posts it in the thread. */
  setAskListener(listener: (threadId: string, card: RepoGuardCard) => void): void {
    this.onAsk = listener;
  }

  /** `prepareTurn` for a thread's turn: posts the card there when there is one. */
  prepareThreadTurn(cwd: string, threadId: string | undefined): ClaudeRepoGuardFlags {
    // A turn outside a thread (the usage probe) has nowhere to show a card, so asks nothing.
    const turn = this.prepareTurn(cwd, { ask: Boolean(threadId && this.onAsk) });
    if (turn.ask && threadId) {
      try {
        this.onAsk?.(threadId, turn.ask);
      } catch {
        // The card is a courtesy; the flags already keep the items off.
      }
    }
    return turn.flags;
  }

  isTrusted(repoRoot: string): boolean {
    return this.trusted.has(path.resolve(repoRoot));
  }

  /** Every hook group and server in the repo at `cwd`, with Luka's decision. */
  list(cwd: string): { repoRoot: string; items: RepoGuardItemView[] } {
    const repoRoot = repoRootOf(cwd);
    const trusted = this.isTrusted(repoRoot);
    const decisions = this.data.repos[repoRoot]?.decisions ?? {};
    const items = readClaudeRepoGuardItems(cwd).map((item) => ({
      ...item,
      state: trusted ? ("allow" as const) : decisions[item.id]?.decision ?? ("pending" as const)
    }));
    return { repoRoot, items };
  }

  /**
   * Before a Claude turn in `cwd`: the flags that keep everything not allowed off, and the
   * items to ask about (each is asked once; marked as asked here).
   */
  prepareTurn(cwd: string, opts: { ask?: boolean } = { ask: true }): RepoGuardTurn {
    const { repoRoot, items } = this.list(cwd);
    const flags = claudeRepoGuardFlags(items, (item) => (item as RepoGuardItemView).state === "allow");
    const entry = this.data.repos[repoRoot];
    const fresh = items.filter((item) => item.state === "pending" && !entry?.asked[item.id]);
    if (fresh.length === 0 || !opts.ask) return { flags };
    const now = new Date().toISOString();
    const e = this.entry(repoRoot);
    for (const item of fresh) e.asked[item.id] = now;
    this.save();
    return {
      flags,
      ask: {
        repoRoot,
        repoName: path.basename(repoRoot),
        items: fresh.map(({ state: _state, ...item }) => item)
      }
    };
  }

  decide(repoRoot: string, item: { id: string; name: string }, decision: RepoGuardDecision): void {
    const e = this.entry(path.resolve(repoRoot));
    e.decisions[item.id] = { decision, at: new Date().toISOString(), name: item.name };
    this.save();
  }
}
