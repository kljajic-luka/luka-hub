import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import fs from "node:fs";
import { StringDecoder } from "node:string_decoder";
import {
  AntigravityAdapter,
  ClaudeCodeAdapter,
  CodexAdapter,
  type AgentAdapter,
  type AgentEvent,
  type ClaudeCodeConfig,
  type CodexConfig,
  type ChildProcessLike,
  type EffortLevel,
  type GitIdentity,
  type SpawnLike
} from "@luka-ai-hub/core";
import { killStrays } from "./strays.js";
import { UsageMeter, type ReportedUsage, type TokenCounts } from "./usage.js";

/**
 * One agent turn of an autonomous run (ADR 0027). It goes through the hub's own
 * `AntigravityAdapter.stream()`, so stream-json is parsed once, by
 * `parseAntigravityNdjsonLine`, and the agent guards and account HOME apply as in any hub
 * turn. agy runs in its own process group: Stop and the timeout kill the whole group
 * (agy plus anything it started, such as a test run), and the turn only resolves once the
 * group is gone, so a steer never overlaps a dying agent. Commands agy put in groups of
 * their own are swept up afterwards (`strays.ts`).
 *
 * The Claude lane (ADR 0053) is the same turn over `ClaudeCodeAdapter`: same process group,
 * ceilings, log and result, so the runner never has to know which engine ran. The Codex seat
 * (ADR 0057, slice e) is the same turn over `CodexAdapter`.
 */

export interface AgentTurnInput {
  /** The Google account's own HOME (`.hub/agy-accounts/<n>`); unset for the Claude lane. */
  home?: string;
  /** The run's worktree. */
  cwd: string;
  prompt: string;
  /** Resume this agy conversation (a steer). */
  conversationId?: string;
  /** When agy can't resume: run once fresh with this context instead. */
  resumeFallbackContext?: string;
  addDirs: string[];
  /** Raw stream-json and stderr are appended here as they arrive. */
  logFile: string;
  gitIdentity: GitIdentity;
  model: string;
  effort: EffortLevel;
  mode?: string;
  timeoutMs: number;
  /**
   * Live token and tool-call ceilings for this turn (`budget.ts`, ADR 0032 slice 3). The turn
   * is stopped at the step that crosses one; `overBudget` says which. The time ceiling is
   * `timeoutMs`. Unset means no limit of that kind.
   */
  ceilings?: TurnCeilings;
  /** Aborting kills the agent's process group. */
  signal: AbortSignal;
  onEvent?: (ev: AgentEvent) => void;
  /** agy's process group id, once spawned (null when it exits). */
  onProcess?: (pgid: number | null) => void;
  /** The turn's running totals, after every event that changed them. */
  onUsage?: (now: { tokens: TokenCounts; toolCalls: number }) => void;
}

export interface TurnCeilings {
  inputTokens?: number;
  outputTokens?: number;
  toolCalls?: number;
}

/** The limit a turn crossed and what it had used then (the crossing step is included). */
export interface TurnOverrun {
  limit: "input" | "output" | "tools";
  ceiling: number;
  used: number;
}

export interface AgentTurnResult {
  conversationId?: string;
  /** Error texts from the stream, for quota detection and reasons. */
  errors: string[];
  /**
   * The engine itself said the turn ended on a usage limit: the plan is used up ("quota") or
   * it was only slowed down ("transient"). Unset when its error carried no such verdict.
   */
  limit?: "quota" | "transient";
  aborted: boolean;
  timedOut: boolean;
  finalText: string;
  /** This turn's own tokens: the sum of its steps (`usage.ts`). Absent only on test fakes. */
  usage?: TokenCounts;
  /** Tool calls the turn started. */
  toolCalls?: number;
  /** agy's own final counters: cumulative for the conversation, kept to cross-check `usage`. */
  reported?: ReportedUsage;
  /** The turn was stopped because it crossed a token or tool-call ceiling. */
  overBudget?: TurnOverrun;
  /** Where the turn's budget went, in one sentence (`UsageMeter.autopsy`). */
  autopsy?: string;
  durationMs?: number;
}

export type AgentTurn = (input: AgentTurnInput) => Promise<AgentTurnResult>;

/** Grace between SIGTERM and SIGKILL (ADR 0027 decision 3). */
export const KILL_GRACE_MS = 5_000;

function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * SIGTERM to the whole group, SIGKILL after the grace, then waits until nothing in the
 * group is left (or `maxWaitMs`). Returns true when the group is gone.
 */
export async function killProcessGroup(pgid: number, graceMs = KILL_GRACE_MS, maxWaitMs = graceMs + 3_000): Promise<boolean> {
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pgid, sig);
    } catch {
      // Already gone.
    }
  };
  if (!groupAlive(pgid)) return true;
  signal("SIGTERM");
  const started = Date.now();
  let killed = false;
  while (Date.now() - started < maxWaitMs) {
    if (!groupAlive(pgid)) return true;
    if (!killed && Date.now() - started >= graceMs) {
      signal("SIGKILL");
      killed = true;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return !groupAlive(pgid);
}

let helpCache: { bin: string; text: Promise<string> } | null = null;

function probeHelpOnce(bin: string, spawnFn: SpawnLike): Promise<string> {
  if (helpCache?.bin === bin) return helpCache.text;
  const text = new Promise<string>((resolve) => {
    let out = "";
    const child = spawnFn(bin, ["--help"], { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout?.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", () => resolve(""));
    child.on("close", () => resolve(out));
  });
  helpCache = { bin, text };
  void text.then((t) => {
    if (!t && helpCache?.text === text) helpCache = null;
  });
  return text;
}

interface TurnOptions {
  /** Tests inject a fake child; the default spawns the agent in its own process group. */
  spawnFn?: SpawnLike;
  killGraceMs?: number;
}

export interface AgyTurnOptions extends TurnOptions {
  agyBin: string;
  /** Tests: skip the `agy --help` probe. */
  helpText?: string;
}

/** What differs between the engines: the adapter, and how its output reaches the meter. */
interface TurnEngine {
  adapter(input: AgentTurnInput, spawnFn: SpawnLike): AgentAdapter;
  /** One line of the agent's stdout, for counts the adapter's events leave out. */
  onLine?(line: string, meter: UsageMeter): void;
  /** Rewrites an event before anything else sees it. */
  mapEvent?(): (ev: AgentEvent) => AgentEvent;
  /** An event, for counts that only its fields carry. */
  onEvent?(ev: AgentEvent, meter: UsageMeter): void;
}

export function createAgyTurn(opts: AgyTurnOptions): AgentTurn {
  return createTurn(opts, {
    adapter: (input, spawnFn) =>
      new AntigravityAdapter({
        bin: opts.agyBin,
        editMode: input.mode ?? "accept-edits",
        editSkipPermissions: true,
        resolveAccountHome: () => input.home,
        spawnFn,
        checkBinary: async () => true,
        ...(opts.helpText !== undefined
          ? { helpText: opts.helpText }
          : { probeHelp: (bin: string) => probeHelpOnce(bin, opts.spawnFn ?? ((c, a, o) => nodeSpawn(c, a, o) as unknown as ChildProcessLike)) })
      })
  });
}

export interface ClaudeTurnOptions extends TurnOptions {
  /** The hub's own Claude settings: the binary, the personal config dir, the usage hook. */
  claude: Pick<ClaudeCodeConfig, "checkPersonalLogin" | "onLoginRejected" | "bin" | "personalAnthropicApiKey" | "claudeConfigDir" | "hostDefaultConfigDir" | "baseEnv" | "onRateLimit" | "resolveRepoGuard" | "protectedFiles">;
}

/**
 * The Claude lane's turn. Nobody is there to answer or approve, so it edits without asking,
 * like the agy lanes, and loses what an unattended run must not have: pushes and `gh` (the
 * runner publishes), every MCP server and claude.ai connector (mail, calendar, files), and
 * Luka's auto-memory, which a run would otherwise read and write.
 */
/** Restores the started tool's name onto its finished `tool_result` event for live diff tracking. */
function restoreToolNames(): (ev: AgentEvent) => AgentEvent {
  const names = new Map<string, string>();
  return (ev) => {
    if (ev.type !== "tool" || !ev.toolId) return ev;
    if (ev.toolStatus === "running") {
      if (ev.text) names.set(ev.toolId, ev.text);
      return ev;
    }
    const name = names.get(ev.toolId);
    return name ? { ...ev, text: name } : ev;
  };
}

export function createClaudeTurn(opts: ClaudeTurnOptions): AgentTurn {
  return createTurn(opts, {
    adapter: (_input, spawnFn) =>
      new ClaudeCodeAdapter({
        ...opts.claude,
        editPermissionMode: "bypassPermissions",
        strictMcp: true,
        allowPrWorkflow: false,
        spawnFn: (cmd, args, options) => spawnFn(cmd, args, { ...options, env: { ...options.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } }),
        checkBinary: async () => true
      }),
    onLine: (line, meter) => meter.observeClaudeLine(line),
    // Claude reports a finished call as "tool_result"; the runner watches for edits by name.
    mapEvent: restoreToolNames
  });
}

export interface CodexTurnOptions extends TurnOptions {
  /** The hub's own Codex settings: the binary, the guard folders, the usage hook. */
  codex: Pick<CodexConfig, "bin" | "baseEnv" | "onRateLimit" | "personalGhConfigDir" | "gitGuardHooksDir" | "ghShimDir" | "requestTimeoutMs" | "interruptGraceMs">;
}

/**
 * The Codex seat's turn (ADR 0057, slice e). It runs on Luka's own ChatGPT sign-in through
 * the unmodified `codex app-server`: the adapter checks the sign-in before every turn and
 * refuses an API key, and its child environment carries no key of any kind. Like the other
 * seats it edits without asking and cannot push or use `gh`; the runner publishes.
 */
export function createCodexTurn(opts: CodexTurnOptions): AgentTurn {
  return createTurn(opts, {
    adapter: (_input, spawnFn) =>
      new CodexAdapter({
        ...opts.codex,
        allowPrWorkflow: false,
        spawnFn,
        checkBinary: async () => true
      }),
    mapEvent: restoreToolNames,
    onEvent: (ev, meter) => {
      if (ev.request) meter.observeRequest(ev.request);
    }
  });
}

function createTurn(opts: TurnOptions, engine: TurnEngine): AgentTurn {
  const baseSpawn: SpawnLike =
    opts.spawnFn ??
    ((cmd, args, options: SpawnOptions) => nodeSpawn(cmd, args, { ...options, detached: true }) as unknown as ChildProcessLike);

  return async (input) => {
    let child: (ChildProcessLike & { pid?: number }) | null = null;
    let exited: Promise<void> = Promise.resolve();
    const log = fs.createWriteStream(input.logFile, { flags: "a", mode: 0o600 });
    const meter = new UsageMeter();
    const mapEvent = engine.mapEvent?.();

    const spawnFn: SpawnLike = (cmd, args, options) => {
      const c = baseSpawn(cmd, args, options) as ChildProcessLike & { pid?: number };
      child = c;
      c.stdout?.on("data", (d: Buffer) => log.write(d));
      if (engine.onLine) {
        const decoder = new StringDecoder("utf8");
        let rest = "";
        c.stdout?.on("data", (d: Buffer) => {
          const lines = (rest + decoder.write(d)).split("\n");
          rest = lines.pop() ?? "";
          for (const line of lines) engine.onLine!(line, meter);
        });
        c.stdout?.on("end", () => {
          const tail = rest + decoder.end();
          rest = "";
          if (tail) engine.onLine!(tail, meter);
        });
      }
      c.stderr?.on("data", (d: Buffer) => log.write(d));
      exited = new Promise<void>((resolve) => {
        c.on("close", () => resolve());
        c.on("error", () => resolve());
      });
      if (typeof c.pid === "number") input.onProcess?.(c.pid);
      // Stop arrived before agy started: the adapter's abort listener would never fire.
      if (turnAbort.signal.aborted) {
        killing = null;
        setImmediate(stopChild);
      }
      return c;
    };

    const adapter = engine.adapter(input, spawnFn);

    const turnAbort = new AbortController();
    let aborted = false;
    let timedOut = false;
    let killing: Promise<unknown> | null = null;
    const stopChild = () => {
      if (killing) return;
      const c = child as (ChildProcessLike & { pid?: number }) | null;
      if (c && typeof c.pid === "number" && !opts.spawnFn) {
        killing = killProcessGroup(c.pid, opts.killGraceMs);
      } else {
        c?.kill("SIGTERM");
        killing = Promise.resolve();
      }
      turnAbort.abort();
    };
    const onAbort = () => {
      aborted = true;
      stopChild();
    };
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      stopChild();
    }, input.timeoutMs);

    const errors: string[] = [];
    let limit: "quota" | "transient" | undefined;
    let conversationId: string | undefined;
    let finalText = "";
    const startedAt = Date.now();
    let overBudget: TurnOverrun | undefined;
    let counted = 0;
    const crossed = (): TurnOverrun | undefined => {
      const c = input.ceilings;
      if (!c) return undefined;
      if (c.inputTokens !== undefined && meter.tokens.input > c.inputTokens) return { limit: "input", ceiling: c.inputTokens, used: meter.tokens.input };
      if (c.outputTokens !== undefined && meter.tokens.output > c.outputTokens) return { limit: "output", ceiling: c.outputTokens, used: meter.tokens.output };
      if (c.toolCalls !== undefined && meter.toolCalls > c.toolCalls) return { limit: "tools", ceiling: c.toolCalls, used: meter.toolCalls };
      return undefined;
    };
    try {
      for await (const streamed of adapter.stream({
        prompt: input.prompt,
        cwd: input.cwd,
        executionMode: "edit",
        model: input.model,
        effort: input.effort,
        gitIdentity: input.gitIdentity,
        addDirs: input.addDirs,
        signal: turnAbort.signal,
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        ...(input.resumeFallbackContext !== undefined ? { resumeFallbackContext: input.resumeFallbackContext } : {})
      })) {
        const ev = mapEvent ? mapEvent(streamed) : streamed;
        if (ev.conversationId) conversationId = ev.conversationId;
        if (ev.type === "error" && ev.error && !(aborted || timedOut || overBudget)) {
          errors.push(ev.error);
          if (ev.usage?.status === "rate_limited") limit = ev.usage.code === "quota_exceeded" ? "quota" : "transient";
        }
        if (ev.type === "done" && ev.text) finalText = ev.text;
        meter.observe(ev);
        engine.onEvent?.(ev, meter);
        const total = meter.tokens.input + meter.tokens.output + meter.toolCalls;
        if (input.onUsage && total !== counted) {
          counted = total;
          input.onUsage({ tokens: { ...meter.tokens }, toolCalls: meter.toolCalls });
        }
        input.onEvent?.(ev);
        if (!overBudget && !aborted && !timedOut) {
          overBudget = crossed();
          if (overBudget) stopChild();
        }
      }
    } catch (err) {
      if (!aborted && !timedOut && !overBudget) errors.push(err instanceof Error ? err.message : String(err));
    } finally {
      clearTimeout(timer);
      input.signal.removeEventListener("abort", onAbort);
    }
    // Wait for agy itself, then make sure nothing it started is left in its group.
    if (killing) await killing;
    await Promise.race([exited, new Promise((r) => setTimeout(r, (opts.killGraceMs ?? KILL_GRACE_MS) + 3_000))]);
    const c = child as (ChildProcessLike & { pid?: number }) | null;
    if (c && typeof c.pid === "number" && !opts.spawnFn && groupAlive(c.pid)) {
      await killProcessGroup(c.pid, 1_000);
    }
    const strays = opts.spawnFn ? [] : await killStrays([input.cwd, ...input.addDirs]);
    if (strays.length) log.write(`[runner] stopped ${strays.length} process(es) the turn left running: ${strays.join(", ")}\n`);
    input.onProcess?.(null);
    await new Promise<void>((resolve) => log.end(resolve));
    return {
      conversationId,
      errors,
      ...(limit ? { limit } : {}),
      aborted,
      timedOut,
      finalText,
      usage: meter.turnTokens(Boolean(input.conversationId)),
      toolCalls: meter.toolCalls,
      ...(meter.reported ? { reported: meter.reported } : {}),
      ...(overBudget ? { overBudget } : {}),
      autopsy: meter.autopsy(),
      durationMs: Date.now() - startedAt
    };
  };
}

/** The tail of a log file (for quota detection on stderr). */
export function readLogTail(file: string, bytes = 64 * 1024): string {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, bytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      return buf.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}
