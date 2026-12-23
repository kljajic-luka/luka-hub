/**
 * Queries Sotto's Claude sessions via `Sotto --remote-sessions` (ADR 0086 decision 10).
 *
 * Fixed binary and fixed argument only. Logs and callers never see raw process errors; the
 * hub validates the single JSON line and cleans up the child on timeout or phone abort.
 */
import { spawn } from "node:child_process";
import {
  ACTIONS_PROTOCOL_VERSION,
  errorAnswer,
  knownErrorCode,
  outcomeOf,
  parseLine,
  sottoEnv,
  type ErrorCode,
  type RelayLimits
} from "./relay.js";

const SOTTO_SESSIONS_ARGS = ["--remote-sessions"];
const SESSION_STATES = new Set(["working", "needsMe", "done"]);
const SERVICE_UNAVAILABLE_CODES = new Set<ErrorCode>(["notSetUp", "notSignedIn", "busy", "switchedOff", "timedOut"]);

function isValidSessionItem(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    typeof item.folder === "string" &&
    typeof item.updatedAt === "string" &&
    typeof item.state === "string" &&
    SESSION_STATES.has(item.state)
  );
}

type SessionsResult =
  | { ok: true; body: { v: 2; type: "sessions"; sessions: unknown[] }; count: number; outcome: string }
  | { ok: false; status: 502 | 503; body: ReturnType<typeof errorAnswer>; count: 0; outcome: string };

/**
 * Queries Sotto's Claude sessions via `Sotto --remote-sessions` and returns the parsed JSON line.
 * Resolves only after the child exits, with clean SIGTERM -> SIGKILL cleanup on timeout or abort.
 */
export function relaySessions(opts: {
  binary: string;
  limits: RelayLimits;
  signal: AbortSignal;
}): Promise<SessionsResult> {
  const { limits, signal } = opts;
  return new Promise((resolve) => {
    let result: SessionsResult | undefined;
    let received = 0;
    let rest: Buffer = Buffer.alloc(0);
    let force: NodeJS.Timeout | undefined;
    const child = spawn(opts.binary, SOTTO_SESSIONS_ARGS, {
      cwd: "/",
      env: sottoEnv(process.env),
      stdio: ["ignore", "pipe", "ignore"]
    });

    const settle = (next: SessionsResult, terminate: boolean) => {
      if (result) return;
      result = next;
      clearTimeout(deadline);
      force = setTimeout(() => {
        child.kill("SIGKILL");
        child.stdout.destroy();
      }, limits.graceMs);
      if (terminate) child.kill("SIGTERM");
    };

    const fail = (code: ErrorCode, message: string, status: 502 | 503, terminate = true) =>
      settle(
        { ok: false, status, body: errorAnswer(code, message, ACTIONS_PROTOCOL_VERSION), count: 0, outcome: `error ${code}` },
        terminate
      );

    const phoneGone = () =>
      settle(
        {
          ok: false,
          status: 503,
          body: errorAnswer("failed", "Cancelled", ACTIONS_PROTOCOL_VERSION),
          count: 0,
          outcome: "phone gone"
        },
        true
      );

    const finish = () => {
      clearTimeout(deadline);
      clearTimeout(force);
      signal.removeEventListener("abort", phoneGone);
      resolve(
        result ?? {
          ok: false,
          status: 502,
          body: errorAnswer("failed", "Could not read Sotto sessions", ACTIONS_PROTOCOL_VERSION),
          count: 0,
          outcome: "error failed"
        }
      );
    };

    const deadline = setTimeout(() => fail("timedOut", "Sotto took too long", 503), limits.sessionsMs);

    const read = (json: string) => {
      if (!json.trim() || result) return;
      const line = parseLine(json);
      if (!line) return fail("failed", "Could not read Sotto sessions", 502);
      if (
        line.v === ACTIONS_PROTOCOL_VERSION &&
        line.type === "sessions" &&
        Array.isArray(line.sessions) &&
        line.sessions.every(isValidSessionItem)
      ) {
        return settle(
          {
            ok: true,
            body: { v: ACTIONS_PROTOCOL_VERSION, type: "sessions", sessions: line.sessions },
            count: line.sessions.length,
            outcome: "ok"
          },
          false
        );
      }
      if (line.type === "error") {
        const known = knownErrorCode(line.code);
        const code: ErrorCode = known ?? "failed";
        const status: 502 | 503 = SERVICE_UNAVAILABLE_CODES.has(code) ? 503 : 502;
        const message =
          typeof line.message === "string" && line.message.length > 0 && line.message.length <= 500
            ? line.message
            : "Could not list Sotto sessions";
        return settle(
          {
            ok: false,
            status,
            body: errorAnswer(code, message, ACTIONS_PROTOCOL_VERSION),
            count: 0,
            outcome: outcomeOf("error", line.code)
          },
          false
        );
      }
      return fail("failed", "Could not read Sotto sessions", 502);
    };

    child.stdout.on("data", (chunk: Buffer) => {
      if (result) return;
      received += chunk.length;
      if (received > limits.answerBytes) return fail("failed", "The answer was too long", 502);
      rest = Buffer.concat([rest, chunk]);
      for (let at = rest.indexOf(10); at >= 0 && !result; at = rest.indexOf(10)) {
        const json = rest.toString("utf8", 0, at);
        rest = rest.subarray(at + 1);
        read(json);
      }
    });
    child.on("error", () => {
      if (child.pid !== undefined) return;
      fail("notSetUp", "Sotto is not installed on the Mac", 503, false);
      finish();
    });
    child.on("close", () => {
      if (!result && rest.length > 0) read(rest.toString("utf8"));
      if (!result) fail("failed", "Could not read Sotto sessions", 502, false);
      finish();
    });
    signal.addEventListener("abort", phoneGone, { once: true });
    if (signal.aborted) phoneGone();
  });
}
