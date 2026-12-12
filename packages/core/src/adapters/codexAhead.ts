import { createHash } from "node:crypto";
import type { CodexAppServer } from "./codexAppServer.js";

/**
 * Codex starts ahead (ADR 0057, agents plan slice b2).
 *
 * A Codex turn spends about 1.2 s before the model is even asked: spawning `codex app-server`,
 * `initialize` and the `account/read` sign-in check (about 1 s on its own). The hub starts the
 * next turn's child for one thread ahead of time; it runs `initialize` and the sign-in check,
 * then waits. The turn takes it over only when it would have built exactly the same child.
 *
 * The guard does not change (ADR 0051, 0052): a child belongs to one thread and serves one
 * turn, and the turn still runs its own sign-in check in it. A waiting child sends no prompt,
 * so it spends no quota and needs no kickoff opt-in (ADR 0059).
 *
 * Measured on Codex CLI 0.175.0: a child that is already running answers `account/read` from
 * memory in about 2 ms (it does not notice a sign-out made elsewhere, hence the 5-minute limit
 * and `noteAccount`), and it reads `AGENTS.md` and `config.toml` again at every `thread/start`,
 * so a waiting child never starts a turn on an old brain. It exits when the hub dies.
 */

/** A waiting child is killed after 5 minutes. */
export const CODEX_AHEAD_MAX_WAIT_MS = 5 * 60_000;
/** One waiting child per thread, two in total. */
export const CODEX_AHEAD_MAX_CHILDREN = 2;

export type CodexAheadDropReason =
  /** Waited longer than the limit. */
  | "expired"
  /** The turn's binary, folder or guarded environment differs from the waiting child's. */
  | "inputs_changed"
  /** A third thread wanted a child: the oldest one goes. */
  | "evicted"
  /** The sign-in the hub last saw is not the one this child checked. */
  | "account_changed"
  /** The child's own sign-in check failed: not signed in, or not on ChatGPT. */
  | "not_signed_in"
  /** The child exited by itself. */
  | "exited"
  /** The hub is stopping. */
  | "stopped";

/**
 * Everything a turn's child depends on: the binary, the working folder and the whole guarded
 * environment (git identity, push guard, `gh` config, PATH). Two equal keys build the same child.
 */
export function codexChildKey(bin: string, cwd: string | undefined, env: NodeJS.ProcessEnv): string {
  const entries = Object.entries(env)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify([bin, cwd ?? null, entries])).digest("hex");
}

/**
 * One sign-in as `account/read` reports it, hashed so that nothing personal is kept. Built from
 * Codex's own answer, never from `~/.codex/auth.json`.
 */
export function codexAccountKey(account: unknown): string | null {
  if (!account || typeof account !== "object") return null;
  const a = account as Record<string, unknown>;
  return createHash("sha256")
    .update(JSON.stringify([a.type ?? null, a.email ?? null, a.planType ?? null, a.workspaceName ?? null]))
    .digest("hex");
}

interface WaitingChild {
  threadId: string;
  key: string;
  server: CodexAppServer;
  startedAt: number;
  /** The account key once the sign-in check passed; null when it failed. Never rejects. */
  ready: Promise<string | null>;
  timer?: ReturnType<typeof setTimeout>;
}

export interface CodexWaitingChildrenOptions {
  maxWaitMs?: number;
  maxChildren?: number;
  now?: () => number;
  onDrop?: (threadId: string, reason: CodexAheadDropReason) => void;
}

/** The children started ahead, at most one per thread. Pure bookkeeping: the adapter builds them. */
export class CodexWaitingChildren {
  private readonly byThread = new Map<string, WaitingChild>();
  private accountKey: string | null = null;
  private readonly maxWaitMs: number;
  private readonly maxChildren: number;
  private readonly now: () => number;

  constructor(private readonly opts: CodexWaitingChildrenOptions = {}) {
    this.maxWaitMs = opts.maxWaitMs ?? CODEX_AHEAD_MAX_WAIT_MS;
    this.maxChildren = Math.max(1, opts.maxChildren ?? CODEX_AHEAD_MAX_CHILDREN);
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    return this.byThread.size;
  }

  has(threadId: string): boolean {
    return this.byThread.has(threadId);
  }

  /**
   * Starts a child for `threadId` unless an equal one already waits. `check` starts the child
   * and runs the sign-in check; it resolves to the account key, or rejects.
   */
  start(threadId: string, key: string, create: () => CodexAppServer, check: (server: CodexAppServer) => Promise<string>): void {
    const existing = this.byThread.get(threadId);
    if (existing) {
      if (existing.key === key && !existing.server.exited) return;
      this.drop(existing, "inputs_changed");
    }
    while (this.byThread.size >= this.maxChildren) {
      const oldest = this.byThread.values().next().value;
      if (!oldest) break;
      this.drop(oldest, "evicted");
    }
    const server = create();
    const child: WaitingChild = { threadId, key, server, startedAt: this.now(), ready: Promise.resolve(null) };
    this.byThread.set(threadId, child);
    child.ready = check(server).then(
      (account) => {
        if (this.accountKey && account !== this.accountKey) {
          this.dropIfWaiting(child, "account_changed");
          return null;
        }
        return account;
      },
      () => {
        this.dropIfWaiting(child, server.exited ? "exited" : "not_signed_in");
        return null;
      }
    );
    child.timer = setTimeout(() => this.dropIfWaiting(child, "expired"), this.maxWaitMs);
    child.timer.unref?.();
    server.onExit(() => this.dropIfWaiting(child, "exited"));
  }

  /**
   * Hands the waiting child to a turn when it was built from the same key, passed its sign-in
   * check and is younger than the limit. The child leaves the pool either way: it serves at
   * most one turn. A child still in its sign-in check is waited for, since it is ahead of a
   * new one. Undefined means the turn starts its own child, as before.
   */
  async take(threadId: string, key: string): Promise<CodexAppServer | undefined> {
    const child = this.byThread.get(threadId);
    if (!child) return undefined;
    this.forget(child);
    if (child.key !== key) {
      this.close(child, "inputs_changed");
      return undefined;
    }
    const account = await child.ready;
    let reason: CodexAheadDropReason | undefined;
    if (!account) reason = "not_signed_in";
    else if (this.accountKey && account !== this.accountKey) reason = "account_changed";
    else if (child.server.exited) reason = "exited";
    else if (this.now() - child.startedAt > this.maxWaitMs) reason = "expired";
    if (reason) {
      this.close(child, reason);
      return undefined;
    }
    return child.server;
  }

  /** The sign-in the hub has just seen. Waiting children checked on another one are killed. */
  noteAccount(key: string | null): void {
    if (key === this.accountKey) return;
    this.accountKey = key;
    for (const child of [...this.byThread.values()]) {
      void child.ready.then((account) => {
        if (account && account !== this.accountKey) this.dropIfWaiting(child, "account_changed");
      });
    }
  }

  /** Kills every waiting child (the hub stops). */
  stop(): void {
    for (const child of [...this.byThread.values()]) this.drop(child, "stopped");
  }

  private dropIfWaiting(child: WaitingChild, reason: CodexAheadDropReason): void {
    if (this.byThread.get(child.threadId) === child) this.drop(child, reason);
  }

  private drop(child: WaitingChild, reason: CodexAheadDropReason): void {
    this.forget(child);
    this.close(child, reason);
  }

  private forget(child: WaitingChild): void {
    if (this.byThread.get(child.threadId) === child) this.byThread.delete(child.threadId);
    if (child.timer) clearTimeout(child.timer);
  }

  private close(child: WaitingChild, reason: CodexAheadDropReason): void {
    child.server.close();
    this.opts.onDrop?.(child.threadId, reason);
  }
}
