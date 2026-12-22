import { spawn as nodeSpawn } from "node:child_process";
import crypto from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import path from "node:path";
import { applyAgentGuards, blockedGhConfigDir, BLOCKED_PUSH_SCHEME, type GitIdentity, type SpawnLike } from "@luka-ai-hub/core";
import { killProcessGroup } from "./autoRun/agentTurn.js";

/**
 * Commands Luka runs from a code block in a thread (ADR 0054). A run starts only from his
 * click, in the thread's own folder, with a clean Terminal-like environment. Runs live in
 * memory: they survive a reload and a locked phone, not a hub restart.
 */

export const MAX_COMMAND_CHARS = 8_000;
/** The newest output kept per run; older text is dropped and the view says so. */
export const MAX_OUTPUT_CHARS = 512 * 1024;
export const MAX_RUNNING = 6;
const MAX_KEPT = 60;

export type CommandRunStatus = "running" | "exited" | "stopped" | "failed";

export interface CommandRunView {
  id: string;
  threadId: string;
  /** The code block as the agent wrote it, so a reloaded page finds its output again. */
  source: string;
  command: string;
  folder: string;
  branch: string | null;
  status: CommandRunStatus;
  exitCode: number | null;
  error?: string;
  startedAt: string;
  endedAt: string | null;
  /** Characters dropped from the start of the output. */
  dropped: number;
}

export interface CommandOutput {
  run: CommandRunView;
  /** Output from `from` on; `from` is later than asked when older text was dropped. */
  from: number;
  text: string;
  next: number;
}

export interface CommandIssue {
  kind: "placeholder" | "risky" | "terminal";
  reason: string;
}

const START = String.raw`(?:^|[\n;&|(]\s*|\b(?:xargs|env|time|nohup|exec)\s+)`;
const at = (body: string) => new RegExp(START + body, "m");

const TERMINAL: readonly [RegExp, string][] = [
  [at(String.raw`sudo\b`), "sudo asks for a password, which only a real terminal can take. Copy it to Terminal instead."],
  [at(String.raw`(?:vim?|nano|emacs|less|more|top|htop|tmux|screen)\b`), "This opens a full-screen program, which needs a real terminal. Copy it to Terminal instead."],
  [at(String.raw`(?:gh\s+auth\s+login|npm\s+(?:login|adduser)|passwd)\b`), "This asks questions as it goes, which needs a real terminal. Copy it to Terminal instead."]
];

const RISKY: readonly [RegExp, string][] = [
  [at(String.raw`(?:\S*/)?rm\s+(?:\S+\s+)*-{1,2}\w*(?:r|f)`), "Deletes files for good."],
  [/\bfind\b[^\n]*\s-delete\b/, "Deletes files for good."],
  [/\bgit\s+(?:\S+\s+)*?push\b/, "Pushes to a remote."],
  [/\bgit\s+(?:\S+\s+)*?reset\s+[^\n]*--hard\b/, "Throws away uncommitted work."],
  [/\bgit\s+(?:\S+\s+)*?clean\s+[^\n]*-\w*f/, "Deletes untracked files."],
  [/\bgit\s+(?:\S+\s+)*?(?:checkout|restore)\s+(?:--\s+)?\.(?:\s|$)/m, "Throws away uncommitted work."],
  [/\bgit\s+(?:\S+\s+)*?stash\s+(?:drop|clear)\b/, "Deletes stashed work."],
  [/\bgit\s+(?:\S+\s+)*?branch\s+[^\n]*-D\b/, "Deletes a branch, merged or not."],
  [/\bgh\s+(?:pr\s+(?:create|merge|close)|release|repo\s+(?:create|delete|edit)|api\b[^\n]*(?:-X|--method))/, "Changes something on GitHub."],
  [/\b(?:npm|pnpm|yarn)\s+publish\b/, "Publishes a package."],
  [/\bwrangler\s+[^\n]*(?:deploy|publish|delete)\b/, "Changes something that is live."],
  [/\b(?:curl|wget)\b[^\n]*\|\s*(?:ba|z)?sh\b/, "Runs a script straight from the internet."],
  [at(String.raw`(?:kill|pkill|killall)\b`), "Stops other programs."],
  [at(String.raw`(?:launchctl|shutdown|reboot|diskutil|dd|mkfs\S*|crontab|defaults\s+(?:write|delete))\b`), "Changes this Mac itself."],
  [/\b(?:chmod|chown)\s+-R\b/, "Changes permissions on a whole folder."],
  [/\b(?:drop\s+(?:table|database)|truncate\s+table|delete\s+from)\b/i, "Deletes data."]
];

/** What needs Luka's eye before this command runs; null when it can just start. */
export function commandIssue(command: string): CommandIssue | null {
  // Whole-line comments are notes to the reader, not something that runs.
  const code = command.replace(/^\s*#.*$/gm, "");
  for (const [re, reason] of TERMINAL) if (re.test(code)) return { kind: "terminal", reason };
  const placeholder = /<[a-z][\w .-]*>|\bYOUR_[A-Z_]+\b|\/path\/to\//.exec(code);
  if (placeholder) return { kind: "placeholder", reason: `Fill in ${placeholder[0]} first.` };
  const reasons = [...new Set(RISKY.filter(([re]) => re.test(code)).map(([, reason]) => reason))];
  return reasons.length ? { kind: "risky", reason: reasons.join(" ") } : null;
}

export interface CommandEnvOptions {
  gitIdentity?: GitIdentity;
  gitGuardHooksDir?: string;
  personalGhConfigDir?: string;
  claudeConfigDir?: string;
}

/** What closes every push of a project's check. */
export interface CheckGuard {
  /** Every address its Git config could push to. */
  addresses: string[];
  /** Git settings that close this repository's own remotes, the Git folders they hold for, and its
   *  folders, which nothing pushes into either. */
  closed: { rules: string; repositories: string[]; folders: string[] };
  /** A pre-push hook that refuses this project's own pushes. */
  noPush: string;
  /** An empty folder, where a shell finds no profile. */
  empty: string;
  /** What else its copy needs. */
  env: Record<string, string>;
}

const KEEP_ENV = /^(?:HOME|USER|LOGNAME|PATH|SHELL|TMPDIR|LANG|LC_\w+|SSH_AUTH_SOCK|DEVELOPER_DIR)$/;

/** What each command gets, whoever starts it. */
const PLAIN = { PAGER: "cat", GIT_PAGER: "cat", GIT_TERMINAL_PROMPT: "0" };
/** Sign-ins a shell profile could bring back after the guards took them out. */
const NO_SIGN_IN = "unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN CLOUDFLARE_API_TOKEN CLOUDFLARE_API_KEY CF_API_TOKEN CF_API_KEY";

/**
 * What a project's check runs with (ADR 0081). An agent can edit what the check script does, so
 * every push is closed whatever the command says: the strict agent guard, plus this repository's
 * own remotes, which may be a plain folder, an SSH alias or a separate push address, and a
 * pre-push hook for any other address (Git 2.54 and later). Fetching keeps working, and so do
 * pushes between repositories a test just made, with the author it gave them. It stops
 * mistakes and shortcuts, not a script that wants out. The tools of whoever started the hub are
 * not on the path. `CI` is what tools ask to be strict: no server that is already open is reused
 * and no test is left out. Nothing asks for colour, because tests read output.
 */
function checkEnv(base: NodeJS.ProcessEnv, guard: CheckGuard, opts: CommandEnvOptions = {}): NodeJS.ProcessEnv {
  const clean = keep(base);
  clean.PATH = clean.PATH?.split(path.delimiter).filter((dir) => !/[\\/]node_modules[\\/]\.bin[\\/]?$/.test(dir)).join(path.delimiter);
  const closed = [
    // Git reads the names in these conditions as patterns.
    ...guard.closed.repositories.map((dir) => [`includeIf.gitdir:${dir.replace(/[\\*?[\]]/g, "\\$&")}.path`, guard.closed.rules]),
    // One with a sign-in inside stays out of the environment. The strict guard closes all of https.
    ...[...guard.closed.folders, ...guard.addresses].filter((url) => !/^https?:\/\/[^/]*@/i.test(url)).map((url) => [`url.${BLOCKED_PUSH_SCHEME}.pushInsteadOf`, url]),
    ["hook.hub-check.event", "pre-push"], ["hook.hub-check.command", guard.noPush]
  ];
  closed.forEach(([key, value], i) => {
    clean[`GIT_CONFIG_KEY_${i}`] = key;
    clean[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  clean.GIT_CONFIG_COUNT = String(closed.length);
  return {
    ...applyAgentGuards(clean),
    ...(opts.claudeConfigDir ? { CLAUDE_CONFIG_DIR: opts.claudeConfigDir } : {}),
    TERM: "dumb", CI: "true", NO_COLOR: "1",
    ...PLAIN,
    ...guard.env
  };
}

function keep(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) if (value !== undefined && KEEP_ENV.test(key)) clean[key] = value;
  return clean;
}

/**
 * What a fresh Terminal window has, and nothing of the hub's own: its tokens, port and
 * settings would leak into the output or change what the command does.
 */
export function commandEnv(base: NodeJS.ProcessEnv, command: string, opts: CommandEnvOptions = {}): NodeJS.ProcessEnv {
  const clean = keep(base);
  // The push guard (never `main`, only personal remotes) works through git settings in the
  // environment, which a project's own git tests can trip over, so only git and gh get it.
  const guarded = applyAgentGuards(clean, {
    allowPrWorkflow: true,
    personalGhConfigDir: opts.personalGhConfigDir,
    ...(/\b(?:git|gh)\b/.test(command) ? { gitGuardHooksDir: opts.gitGuardHooksDir } : {}),
    gitIdentity: opts.gitIdentity
  });
  if (!opts.personalGhConfigDir) delete guarded.GH_CONFIG_DIR;
  return {
    ...guarded,
    ...(opts.claudeConfigDir ? { CLAUDE_CONFIG_DIR: opts.claudeConfigDir } : {}),
    TERM: "xterm-256color",
    FORCE_COLOR: "1",
    CLICOLOR_FORCE: "1",
    ...PLAIN
  };
}

interface Entry {
  view: CommandRunView;
  output: string;
  pgid: number | null;
  stopping: boolean;
  waiters: Set<() => void>;
  done: Promise<void>;
  /** Stops a command that is still waiting for the folder. */
  waiting: AbortController;
}

export interface CommandRunnerOptions extends CommandEnvOptions {
  baseEnv?: NodeJS.ProcessEnv;
  spawnFn?: SpawnLike;
  killGraceMs?: number;
  now?: () => Date;
}

export class CommandRunner {
  private readonly runs = new Map<string, Entry>();

  constructor(private readonly opts: CommandRunnerOptions = {}) {}

  get running(): number {
    return [...this.runs.values()].filter((e) => e.view.status === "running").length;
  }

  /**
   * `wait` lets an agent that is editing the folder finish first (ADR 0058, slice 3): the run
   * shows why it waits and Stop ends the wait. A command never holds the folder itself, so a
   * dev server left running does not block the next turn.
   */
  start(input: { threadId: string; source: string; command: string; cwd: string; folder: string; branch: string | null;
    /** The hub runs this one as a project's check: every push is closed. */
    check?: CheckGuard;
    wait?: (signal: AbortSignal, note: (text: string) => void) => Promise<void> }): CommandRunView {
    const now = this.opts.now ?? (() => new Date());
    const base = this.opts.baseEnv ?? process.env;
    const env = input.check ? checkEnv(base, input.check, this.opts) : commandEnv(base, input.command, this.opts);
    // A shell that a script starts would read his profiles again, so from here on it finds none.
    const line = input.check
      ? `${NO_SIGN_IN} BASH_ENV ENV; export GH_CONFIG_DIR='${blockedGhConfigDir()}' ZDOTDIR='${input.check.empty}'\n${input.command}` : input.command;
    const view: CommandRunView = {
      id: crypto.randomUUID(),
      threadId: input.threadId,
      source: input.source,
      command: input.command,
      folder: input.folder,
      branch: input.branch,
      status: "running",
      exitCode: null,
      startedAt: now().toISOString(),
      endedAt: null,
      dropped: 0
    };
    const entry: Entry = { view, output: "", pgid: null, stopping: false, waiters: new Set(), done: Promise.resolve(), waiting: new AbortController() };
    this.runs.set(view.id, entry);
    this.prune();

    const spawnFn = this.opts.spawnFn ?? (nodeSpawn as unknown as SpawnLike);
    entry.done = new Promise((resolve) => {
      let settled = false;
      const settle = async (patch: Partial<CommandRunView>) => {
        if (settled) return;
        settled = true;
        // Whatever the command left in the background goes with it. For a project's check, one that
        // left this group is ended too (`copy.ts`).
        if (entry.pgid) await killProcessGroup(entry.pgid, this.opts.killGraceMs);
        entry.pgid = null;
        Object.assign(view, patch, { endedAt: now().toISOString() });
        this.wake(entry);
        resolve();
      };
      const launch = () => {
        if (entry.stopping) return void settle({ status: "stopped", exitCode: null });
        // A login shell, so the command finds what it finds in Terminal. No stdin: a command that
        // asks a question ends instead of waiting forever. Its own group, so Stop gets all of it.
        const child = spawnFn(env.SHELL || "/bin/zsh", ["-lc", line], { cwd: input.cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
        entry.pgid = child.pid ?? null;
        for (const stream of [child.stdout, child.stderr]) {
          const decoder = new StringDecoder("utf8");
          stream?.on("data", (d: Buffer) => this.append(entry, decoder.write(d)));
        }
        const exited = (code: number | null) => void settle({ status: entry.stopping ? "stopped" : "exited", exitCode: code });
        child.on("error", (err) => void settle({ status: "failed", error: err.message }));
        child.on("close", (code) => exited(code));
        // A background child can hold the pipes open after the shell ended, so `close` never comes.
        (child as unknown as NodeJS.EventEmitter).on("exit", (code: number | null) => setTimeout(() => exited(code), 400));
      };
      if (!input.wait) launch();
      else input.wait(entry.waiting.signal, (text) => this.append(entry, text)).then(launch, () => void settle({ status: "stopped", exitCode: null }));
    });
    return { ...view };
  }

  get(id: string): CommandRunView | null {
    const e = this.runs.get(id);
    return e ? { ...e.view } : null;
  }

  /** The run once it has ended, whatever ended it. */
  async finished(id: string): Promise<CommandRunView | null> {
    await this.runs.get(id)?.done;
    return this.get(id);
  }

  /** A thread's runs, oldest first. */
  list(threadId: string): CommandRunView[] {
    return [...this.runs.values()].filter((e) => e.view.threadId === threadId).map((e) => ({ ...e.view }));
  }

  read(id: string, after = 0): CommandOutput | null {
    const e = this.runs.get(id);
    if (!e) return null;
    const next = e.view.dropped + e.output.length;
    const from = Math.min(Math.max(after, e.view.dropped), next);
    return { run: { ...e.view }, from, text: e.output.slice(from - e.view.dropped), next };
  }

  /** Like `read`, but waits until there is something new, the run ends, or the time is up. */
  async follow(id: string, after: number, waitMs: number, signal?: AbortSignal): Promise<CommandOutput | null> {
    const e = this.runs.get(id);
    if (!e) return null;
    const until = Date.now() + waitMs;
    while (e.view.status === "running" && e.view.dropped + e.output.length <= after && !signal?.aborted) {
      const left = until - Date.now();
      if (left <= 0) break;
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          e.waiters.delete(finish);
          signal?.removeEventListener("abort", finish);
          resolve();
        };
        const timer = setTimeout(finish, left);
        e.waiters.add(finish);
        signal?.addEventListener("abort", finish, { once: true });
      });
    }
    return this.read(id, after);
  }

  async stop(id: string): Promise<CommandRunView | null> {
    const e = this.runs.get(id);
    if (!e) return null;
    if (e.view.status === "running") {
      e.stopping = true;
      e.waiting.abort(new Error("Stopped"));
      if (e.pgid) await killProcessGroup(e.pgid, this.opts.killGraceMs);
      await e.done;
    }
    return { ...e.view };
  }

  async stopThread(threadId: string): Promise<void> {
    await Promise.all(this.list(threadId).map((r) => this.stop(r.id)));
    for (const [id, e] of this.runs) if (e.view.threadId === threadId) this.runs.delete(id);
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.runs.keys()].map((id) => this.stop(id)));
  }

  private append(entry: Entry, text: string): void {
    if (!text) return;
    entry.output += text;
    const over = entry.output.length - MAX_OUTPUT_CHARS;
    if (over > 0) {
      entry.output = entry.output.slice(over);
      entry.view.dropped += over;
    }
    this.wake(entry);
  }

  private wake(entry: Entry): void {
    for (const w of [...entry.waiters]) w();
  }

  private prune(): void {
    for (const [id, e] of this.runs) {
      if (this.runs.size <= MAX_KEPT) return;
      if (e.view.status !== "running") this.runs.delete(id);
    }
  }
}
