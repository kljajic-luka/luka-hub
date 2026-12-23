/**
 * Starts Sotto's code for one take and passes its answer on (ADR 0086 decision 8).
 *
 * The hub is a relay. What a take may hold, the mask, the prompt, the model, the tools and the
 * guards are Sotto's, in Swift, once. The form of the take and of every line is written down in
 * `apps/sotto/Sources/SottoCore/RemoteTake.swift` (`RemoteProtocol`).
 */
import { spawn } from "node:child_process";

/** Where Sotto is installed. No request, header, query or setting can name another program. */
export const SOTTO_BINARY = "/Applications/Sotto.app/Contents/MacOS/Sotto";
const SOTTO_ARGS = ["--remote"];

export const PROTOCOL_VERSION = 1;

export interface RelayLimits {
  /** Sotto says it is ready within this, or it is not a Sotto that knows `--remote`. */
  readyMs: number;
  /** The whole take. Sotto stops a run of its own at 90 s, and a second one for the web at 300 s. */
  takeMs: number;
  /** From being asked to go to being ended. Sotto needs a moment to end the CLI it started. */
  graceMs: number;
  /** Everything Sotto may write for one take. */
  answerBytes: number;
}

export const RELAY_LIMITS: RelayLimits = { readyMs: 10_000, takeMs: 420_000, graceMs: 3_000, answerBytes: 1024 * 1024 };

/** The codes of `RemoteError` and `RemoteRefusal` in Swift. A test compares the two. */
export const ERROR_CODES = ["notSignedIn", "notSetUp", "atLimit", "timedOut", "notAllowed", "failed", "busy", "switchedOff"] as const;
export const REFUSAL_CODES = ["unreadable", "wrongVersion", "tooLong", "noDirection", "badSplit", "agentTask", "connectorAsk"] as const;
type ErrorCode = (typeof ERROR_CODES)[number];
type RefusalCode = (typeof REFUSAL_CODES)[number];

/** The answers the hub gives itself, in the form of Sotto's own lines. */
export const errorAnswer = (code: ErrorCode, message: string) => ({ v: PROTOCOL_VERSION, type: "error", code, message });
export const refusalAnswer = (code: RefusalCode, message: string) => ({ v: PROTOCOL_VERSION, type: "refused", code, message });

/** One line for the phone: the event's name, and the line as Sotto wrote it. */
interface RelayLine {
  type: "step" | "result" | "refused" | "error";
  json: string;
}

/** What the log may say about a take: how it ended, by a word from a fixed list, and a count. */
interface RelayReport {
  outcome: string;
  steps: number;
}

/** The child gets this and nothing else: no token, no key and no setting of the hub's. */
function sottoEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  for (const name of ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG"]) if (base[name]) env[name] = base[name];
  return env;
}

function parseLine(json: string): { type?: unknown; v?: unknown; code?: unknown } | undefined {
  try {
    const line: unknown = JSON.parse(json);
    return line && typeof line === "object" ? line : undefined;
  } catch {
    return undefined;
  }
}

/** A code from the fixed lists, so nothing else that Sotto wrote can reach the log this way. */
function outcomeOf(type: string, code: unknown): string {
  if (type === "result") return type;
  return `${type} ${[...ERROR_CODES, ...REFUSAL_CODES].find((known) => known === code) ?? "unknown"}`;
}

/**
 * Runs one take. `take` is one line of JSON and goes in on standard input, never as an argument,
 * so it is in no process list. Resolves when the process is gone, so its place is free only then.
 * `onLine` gets exactly one last line, unless the phone went away.
 */
export function relayTake(opts: {
  binary: string;
  take: string;
  limits: RelayLimits;
  signal: AbortSignal;
  onLine(line: RelayLine): void;
}): Promise<RelayReport> {
  const { limits, signal } = opts;
  return new Promise((resolve) => {
    let outcome: string | undefined;
    let steps = 0;
    let ready = false;
    let received = 0;
    let rest: Buffer = Buffer.alloc(0);
    let force: NodeJS.Timeout | undefined;
    const child = spawn(opts.binary, SOTTO_ARGS, { cwd: "/", env: sottoEnv(process.env), stdio: ["pipe", "pipe", "ignore"] });

    const settle = (how: string, line?: RelayLine) => {
      if (outcome) return;
      outcome = how;
      clearTimeout(deadline);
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
    const fail = (code: ErrorCode, message: string) => cut(`error ${code}`, { type: "error", json: JSON.stringify(errorAnswer(code, message)) });
    const notSetUp = () => fail("notSetUp", "Sotto on the Mac has to be updated");
    const phoneGone = () => cut("phone gone");
    const finish = () => {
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
        if (line.type !== "ready" || line.v !== PROTOCOL_VERSION) return notSetUp();
        ready = true;
        clearTimeout(deadline);
        deadline = setTimeout(() => fail("timedOut", "Claude took too long"), limits.takeMs);
        child.stdin.end(`${opts.take}\n`);
      } else if (line.type === "step") {
        steps += 1;
        opts.onLine({ type: "step", json });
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
