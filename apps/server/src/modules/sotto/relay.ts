/**
 * Starts Sotto's code for one take and passes its answer on (ADR 0086 decisions 7, 8).
 *
 * The hub is a relay. What a take may hold, the mask, the prompt, the model, the tools, the
 * digest check and the guards are Sotto's, in Swift, once. The form of the take and of every line
 * is written down in `apps/sotto/Sources/SottoCore/RemoteTake.swift` (`RemoteProtocol`).
 */
import { spawn } from "node:child_process";
import type { ValidatedAnswer } from "./answers.js";

/** Where Sotto is installed. No request, header, query or setting can name another program. */
export const SOTTO_BINARY = "/Applications/Sotto.app/Contents/MacOS/Sotto";
const SOTTO_ARGS = ["--remote"];

export const PROTOCOL_VERSION = 1;
export const ACTIONS_PROTOCOL_VERSION = 2;
type ProtocolVersion = typeof PROTOCOL_VERSION | typeof ACTIONS_PROTOCOL_VERSION;

export interface RelayLimits {
  /** Sotto says it is ready within this, or it is not a Sotto that knows `--remote`. */
  readyMs: number;
  /** The whole take. Sotto stops a run of its own at 90 s, and a second one for the web at 300 s. */
  takeMs: number;
  /** From being asked to go to being ended. Sotto needs a moment to end the CLI it started. */
  graceMs: number;
  /** Everything Sotto may write for one take or session list. */
  answerBytes: number;
  /** Tight time limit for listing Sotto's Claude sessions (`--remote-sessions`). */
  sessionsMs: number;
}

export const RELAY_LIMITS: RelayLimits = {
  readyMs: 10_000,
  takeMs: 420_000,
  graceMs: 3_000,
  answerBytes: 1024 * 1024,
  sessionsMs: 15_000
};

/** The codes of `RemoteError` and `RemoteRefusal` in Swift. A test compares the two. */
export const ERROR_CODES = [
  "notSignedIn",
  "notSetUp",
  "atLimit",
  "timedOut",
  "notAllowed",
  "failed",
  "busy",
  "switchedOff",
  "changed",
  "unclear",
  "noProjects",
  "noConnectors",
  "notTrusted",
  "noAccount"
] as const;
export const REFUSAL_CODES = [
  "unreadable",
  "wrongVersion",
  "tooLong",
  "noDirection",
  "badSplit",
  "agentTask",
  "connectorAsk",
  "needsScreen",
  "cancelled",
  "expired",
  "connectorsOff"
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
type RefusalCode = (typeof REFUSAL_CODES)[number];

/** The answers the hub gives itself, in the form of Sotto's own lines. */
export const errorAnswer = (code: ErrorCode, message: string, version: ProtocolVersion = PROTOCOL_VERSION) => ({
  v: version,
  type: "error" as const,
  code,
  message
});
export const refusalAnswer = (code: RefusalCode, message: string, version: ProtocolVersion = PROTOCOL_VERSION) => ({
  v: version,
  type: "refused" as const,
  code,
  message
});

/** One line for the phone: the event's name, and the line as Sotto wrote it. */
interface RelayLine {
  type: "take" | "step" | "card" | "result" | "refused" | "error";
  json: string;
}

/** What the log may say about a take: how it ended, by a word from a fixed list, and a count. */
interface RelayReport {
  outcome: string;
  steps: number;
}

/** In-memory handle for an active protocol v2 take, enforcing the once-per-take decision latch. */
export interface ActiveTakeHandle {
  sendAnswer(answer: ValidatedAnswer): "ok" | "duplicate" | "gone";
}

interface ParsedLine {
  type?: unknown;
  v?: unknown;
  versions?: unknown;
  code?: unknown;
  message?: unknown;
  sessions?: unknown;
}

/** The child gets this and nothing else: no token, no key and no setting of the hub's. */
export function sottoEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  for (const name of ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG"]) if (base[name]) env[name] = base[name];
  return env;
}

export function parseLine(json: string): ParsedLine | undefined {
  try {
    const line: unknown = JSON.parse(json);
    return line && typeof line === "object" && !Array.isArray(line) ? (line as ParsedLine) : undefined;
  } catch {
    return undefined;
  }
}

export function knownErrorCode(code: unknown): ErrorCode | undefined {
  return ERROR_CODES.find((known) => known === code);
}

/** A code from the fixed lists, so nothing else that Sotto wrote can reach the log this way. */
export function outcomeOf(type: string, code: unknown): string {
  if (type === "result") return type;
  return `${type} ${[...ERROR_CODES, ...REFUSAL_CODES].find((known) => known === code) ?? "unknown"}`;
}

/**
 * Matches Sotto's `ready` handshake against the requested protocol version:
 * - v1 accepts `{"v":1}` or `{"versions":[...,1,...]}` (rejects bare `{"v":2}` for Slice 14 compat).
 * - v2 accepts `{"v":2}` or `{"versions":[...,2,...]}` (rejects old v1-only Sotto `{"v":1}`).
 */
function supportsVersion(line: ParsedLine, version: ProtocolVersion): boolean {
  if (line.type !== "ready") return false;
  if (line.v === version) return true;
  return Array.isArray(line.versions) && line.versions.includes(version);
}

/**
 * Runs one take. `take` is one line of JSON and goes in on standard input, never as an argument,
 * so it is in no process list. Resolves when the process is gone, so its place is free only then.
 * `onLine` gets exactly one last line, unless the phone went away.
 *
 * For protocol v1, stdin is closed immediately after writing `take` and no `take`/`card` events
 * are emitted. For protocol v2, stdin remains open for validated phone answers (`hold`, `cancel`,
 * `pickFolder`) until the take settles, with a strict once-per-take latch on final decisions.
 */
export function relayTake(opts: {
  binary: string;
  take: string;
  version?: ProtocolVersion;
  takeId?: string;
  limits: RelayLimits;
  signal: AbortSignal;
  onReady?(handle: ActiveTakeHandle): void;
  onClose?(): void;
  onLine(line: RelayLine): void;
}): Promise<RelayReport> {
  const { limits, signal } = opts;
  const version: ProtocolVersion = opts.version ?? PROTOCOL_VERSION;
  const interactive = version === ACTIONS_PROTOCOL_VERSION;
  return new Promise((resolve) => {
    let outcome: string | undefined;
    let steps = 0;
    let ready = false;
    let decided = false;
    let closed = false;
    let received = 0;
    let rest: Buffer = Buffer.alloc(0);
    let force: NodeJS.Timeout | undefined;
    const child = spawn(opts.binary, SOTTO_ARGS, { cwd: "/", env: sottoEnv(process.env), stdio: ["pipe", "pipe", "ignore"] });

    const handle: ActiveTakeHandle = {
      sendAnswer(answer) {
        if (closed || outcome || child.stdin.destroyed || !child.stdin.writable) return "gone";
        if (decided) return "duplicate";
        if (answer.type === "hold" || answer.type === "cancel") decided = true;
        child.stdin.write(`${JSON.stringify(answer)}\n`);
        return "ok";
      }
    };

    const settle = (how: string, line?: RelayLine) => {
      if (outcome) return;
      outcome = how;
      closed = true;
      opts.onClose?.();
      clearTimeout(deadline);
      if (interactive && !child.stdin.destroyed) child.stdin.end();
      if (line) opts.onLine(line);
      force = setTimeout(() => {
        child.kill("SIGKILL");
        // A helper that holds the pipe open is not waited for.
        child.stdout.destroy();
      }, limits.graceMs);
    };
    /** Sotto did not end the take itself. It is asked first: it ends the CLI it started, then goes. */
    const cut = (how: string, line?: RelayLine) => {
      if (outcome) return;
      settle(how, line);
      child.kill("SIGTERM");
    };
    const fail = (code: ErrorCode, message: string) =>
      cut(`error ${code}`, { type: "error", json: JSON.stringify(errorAnswer(code, message, version)) });
    const notSetUp = () => fail("notSetUp", "Sotto on the Mac has to be updated");
    const phoneGone = () => cut("phone gone");
    const finish = () => {
      closed = true;
      opts.onClose?.();
      clearTimeout(force);
      signal.removeEventListener("abort", phoneGone);
      resolve({ outcome: outcome ?? "error unknown", steps });
    };
    let deadline = setTimeout(notSetUp, limits.readyMs);

    const read = (json: string) => {
      const line = parseLine(json);
      if (!line) return;
      if (!ready) {
        // The take is handed over only to a Sotto that speaks this version.
        if (!supportsVersion(line, version)) return notSetUp();
        ready = true;
        clearTimeout(deadline);
        deadline = setTimeout(() => fail("timedOut", "Claude took too long"), limits.takeMs);
        if (interactive) {
          opts.onReady?.(handle);
          opts.onLine({
            type: "take",
            json: JSON.stringify({ v: ACTIONS_PROTOCOL_VERSION, type: "take", takeId: opts.takeId })
          });
          child.stdin.write(`${opts.take}\n`);
        } else {
          child.stdin.end(`${opts.take}\n`);
        }
      } else if (line.type === "step") {
        steps += 1;
        opts.onLine({ type: "step", json });
      } else if (interactive && line.type === "card") {
        opts.onLine({ type: "card", json });
      } else if (line.type === "result" || line.type === "refused" || line.type === "error") {
        settle(outcomeOf(line.type, line.code), { type: line.type, json });
      }
    };

    child.stdout.on("data", (chunk: Buffer) => {
      if (outcome) return;
      received += chunk.length;
      if (received > limits.answerBytes) return fail("failed", "The answer was too long");
      rest = Buffer.concat([rest, chunk]);
      for (let at = rest.indexOf(10); at >= 0 && !outcome; at = rest.indexOf(10)) {
        const json = rest.toString("utf8", 0, at);
        rest = rest.subarray(at + 1);
        read(json);
      }
    });
    // A child that ended before it read the take closes the pipe under the write.
    child.stdin.on("error", () => undefined);
    child.on("error", () => {
      // A process that never started may have no `close` to wait for.
      if (child.pid !== undefined) return;
      fail("notSetUp", "Sotto is not installed on the Mac");
      finish();
    });
    child.on("close", () => {
      if (ready) fail("failed", "The run stopped early");
      else notSetUp();
      finish();
    });
    signal.addEventListener("abort", phoneGone, { once: true });
    if (signal.aborted) phoneGone();
  });
}
