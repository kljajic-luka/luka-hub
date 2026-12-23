import { randomBytes } from "node:crypto";
import { streamSSE } from "hono/streaming";
import type { SharedRouteDeps } from "../../infra/context.js";
import { createBodyLimitMiddleware, HttpError, readJsonObjectBody } from "../../infra/http.js";
import { DEFAULT_SSE_HEARTBEAT_MS } from "../../infra/sse.js";
import { MAX_ANSWER_BYTES, validateAnswer } from "./answers.js";
import {
  ACTIONS_PROTOCOL_VERSION,
  errorAnswer,
  PROTOCOL_VERSION,
  refusalAnswer,
  RELAY_LIMITS,
  relayTake,
  SOTTO_BINARY,
  type ActiveTakeHandle,
  type RelayLimits
} from "./relay.js";
import { relaySessions } from "./sessions.js";

/** The same as `RemoteProtocol.lineBytes`. Sotto checks every length inside it. */
export const MAX_TAKE_BYTES = 128 * 1024;
/** One take, and one more for a new try while the first is still being ended. */
const MOST_AT_ONCE = 2;
/** Concurrent session list queries. Separate from takes so opening the app never blocks a take. */
const MOST_SESSIONS_AT_ONCE = 2;

interface SottoRouteOptions {
  /** `HUB_SOTTO_RELAY=on`. */
  enabled: boolean;
  /** Tests pass a stand-in. The hub never sets it. */
  binary?: string;
  limits?: Partial<RelayLimits>;
}

/**
 * Sotto iPhone relay routes (ADR 0086 decisions 8 and 10):
 * - `POST /api/sotto/takes`: one take from the iPhone, answered as an SSE stream (v1 and v2).
 * - `POST /api/sotto/takes/:id/answer`: one validated answer (`hold`, `cancel`, `pickFolder`) for
 *   an active v2 take, with a strict once-per-take latch on final decisions.
 * - `GET /api/sotto/sessions`: lists Sotto's Claude sessions via `Sotto --remote-sessions`.
 *
 * Every route sits behind the hub's own sign-in and `HUB_SOTTO_RELAY=on`. The hub keeps nothing
 * of a take and logs only fixed outcome codes, counts and durations: never words, headers,
 * addresses, prompts, folder paths or raw error text.
 */
export function registerSottoRoutes({ app }: Pick<SharedRouteDeps, "app">, opts: SottoRouteOptions): void {
  const binary = opts.binary ?? SOTTO_BINARY;
  const limits = { ...RELAY_LIMITS, ...opts.limits };
  const tooLong = refusalAnswer("tooLong", "Too long to send");
  const tooLongAnswer = refusalAnswer("tooLong", "Too long to send", ACTIONS_PROTOCOL_VERSION);
  const activeTakes = new Map<string, ActiveTakeHandle>();
  let running = 0;
  let sessionsRunning = 0;

  app.post("/api/sotto/takes", createBodyLimitMiddleware(MAX_TAKE_BYTES, tooLong), async (c) => {
    if (!opts.enabled) return c.json(errorAnswer("switchedOff", "Sotto for the iPhone is switched off on the Mac"), 503);
    let body: Record<string, unknown>;
    try {
      body = await readJsonObjectBody(c, MAX_TAKE_BYTES);
    } catch (err) {
      if (err instanceof HttpError && err.status === 413) return c.json(tooLong, 413);
      return c.json(refusalAnswer("unreadable", "The Mac could not read the take"), 400);
    }
    const version = body.v === ACTIONS_PROTOCOL_VERSION ? ACTIONS_PROTOCOL_VERSION : PROTOCOL_VERSION;
    // Written again, so it is one line whatever the body looked like.
    const take = JSON.stringify(body);
    if (running >= MOST_AT_ONCE) {
      return c.json(errorAnswer("busy", "The Mac is busy with another take", version), 503);
    }
    running += 1;
    const takeId = version === ACTIONS_PROTOCOL_VERSION ? randomBytes(18).toString("base64url") : undefined;
    const started = Date.now();
    const phone = new AbortController();
    const abort = () => phone.abort();
    c.req.raw.signal.addEventListener("abort", abort, { once: true });
    return streamSSE(c, async (stream) => {
      stream.onAbort(abort);
      let sending: Promise<unknown> = Promise.resolve();
      const send = (event: string, data: string) => {
        sending = sending.then(() => stream.writeSSE({ event, data })).catch(() => undefined);
      };
      // A research run or held card can be quiet for longer than a phone waits for the next byte.
      const heartbeat = setInterval(() => send("ping", "{}"), DEFAULT_SSE_HEARTBEAT_MS);
      try {
        const report = await relayTake({
          binary,
          take,
          version,
          takeId,
          limits,
          signal: phone.signal,
          onReady: takeId ? (handle) => void activeTakes.set(takeId, handle) : undefined,
          onClose: takeId ? () => void activeTakes.delete(takeId) : undefined,
          onLine: (line) => send(line.type, line.json)
        });
        console.log(`[sotto] take ended: ${report.outcome}, ${Date.now() - started} ms, ${report.steps} steps`);
      } finally {
        if (takeId) activeTakes.delete(takeId);
        running -= 1;
        clearInterval(heartbeat);
        c.req.raw.signal.removeEventListener("abort", abort);
        await sending;
      }
    });
  });

  app.post("/api/sotto/takes/:id/answer", createBodyLimitMiddleware(MAX_ANSWER_BYTES, tooLongAnswer), async (c) => {
    if (!opts.enabled) {
      return c.json(errorAnswer("switchedOff", "Sotto for the iPhone is switched off on the Mac", ACTIONS_PROTOCOL_VERSION), 503);
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonObjectBody(c, MAX_ANSWER_BYTES);
    } catch (err) {
      if (err instanceof HttpError && err.status === 413) return c.json(tooLongAnswer, 413);
      return c.json(refusalAnswer("unreadable", "The Mac could not read the answer", ACTIONS_PROTOCOL_VERSION), 400);
    }
    const validated = validateAnswer(body);
    if (!validated.ok) {
      return c.json(refusalAnswer(validated.code, validated.message, ACTIONS_PROTOCOL_VERSION), 400);
    }
    const handle = activeTakes.get(c.req.param("id"));
    if (!handle) {
      return c.json(refusalAnswer("expired", "That take is no longer active", ACTIONS_PROTOCOL_VERSION), 404);
    }
    const sent = handle.sendAnswer(validated.answer);
    if (sent === "duplicate") {
      console.log(`[sotto] answer: ${validated.answer.type} duplicate`);
      return c.json(errorAnswer("notAllowed", "A decision was already sent for this take", ACTIONS_PROTOCOL_VERSION), 409);
    }
    if (sent === "gone") {
      return c.json(refusalAnswer("expired", "That take is no longer active", ACTIONS_PROTOCOL_VERSION), 404);
    }
    console.log(`[sotto] answer: ${validated.answer.type} accepted`);
    return c.json({ ok: true }, 202);
  });

  app.get("/api/sotto/sessions", async (c) => {
    if (!opts.enabled) {
      return c.json(errorAnswer("switchedOff", "Sotto for the iPhone is switched off on the Mac", ACTIONS_PROTOCOL_VERSION), 503);
    }
    if (sessionsRunning >= MOST_SESSIONS_AT_ONCE) {
      return c.json(errorAnswer("busy", "The Mac is busy checking sessions", ACTIONS_PROTOCOL_VERSION), 503);
    }
    sessionsRunning += 1;
    const started = Date.now();
    const phone = new AbortController();
    const abort = () => phone.abort();
    c.req.raw.signal.addEventListener("abort", abort, { once: true });
    try {
      const result = await relaySessions({ binary, limits, signal: phone.signal });
      console.log(`[sotto] sessions ended: ${result.outcome}, ${result.count} sessions, ${Date.now() - started} ms`);
      if (result.ok) return c.json(result.body, 200);
      return c.json(result.body, result.status);
    } finally {
      c.req.raw.signal.removeEventListener("abort", abort);
      sessionsRunning -= 1;
    }
  });
}
