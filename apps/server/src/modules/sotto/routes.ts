import { streamSSE } from "hono/streaming";
import type { SharedRouteDeps } from "../../infra/context.js";
import { createBodyLimitMiddleware, HttpError, readJsonObjectBody } from "../../infra/http.js";
import { DEFAULT_SSE_HEARTBEAT_MS } from "../../infra/sse.js";
import { errorAnswer, refusalAnswer, RELAY_LIMITS, relayTake, SOTTO_BINARY, type RelayLimits } from "./relay.js";

/** The same as `RemoteProtocol.lineBytes`. Sotto checks every length inside it. */
export const MAX_TAKE_BYTES = 128 * 1024;
/** One take, and one more for a new try while the first is still being ended. */
const MOST_AT_ONCE = 2;

interface SottoRouteOptions {
  /** `HUB_SOTTO_RELAY=on`. */
  enabled: boolean;
  /** Tests pass a stand-in. The hub never sets it. */
  binary?: string;
  limits?: Partial<RelayLimits>;
}

/**
 * `POST /api/sotto/takes`: one take from the iPhone, answered as a stream. It sits behind the
 * hub's own sign-in like every route. The hub keeps nothing of a take. Its log says how a take
 * ended, how long it took and how many steps it had: never a word, a header or an error's text.
 */
export function registerSottoRoutes({ app }: Pick<SharedRouteDeps, "app">, opts: SottoRouteOptions): void {
  const binary = opts.binary ?? SOTTO_BINARY;
  const limits = { ...RELAY_LIMITS, ...opts.limits };
  const tooLong = refusalAnswer("tooLong", "Too long to send");
  let running = 0;

  app.post("/api/sotto/takes", createBodyLimitMiddleware(MAX_TAKE_BYTES, tooLong), async (c) => {
    if (!opts.enabled) return c.json(errorAnswer("switchedOff", "Sotto for the iPhone is switched off on the Mac"), 503);
    let take: string;
    try {
      // Written again, so it is one line whatever the body looked like.
      take = JSON.stringify(await readJsonObjectBody(c, MAX_TAKE_BYTES));
    } catch (err) {
      if (err instanceof HttpError && err.status === 413) return c.json(tooLong, 413);
      return c.json(refusalAnswer("unreadable", "The Mac could not read the take"), 400);
    }
    if (running >= MOST_AT_ONCE) return c.json(errorAnswer("busy", "The Mac is busy with another take"), 503);
    running += 1;
    const started = Date.now();
    const phone = new AbortController();
    c.req.raw.signal.addEventListener("abort", () => phone.abort(), { once: true });
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => phone.abort());
      let sending: Promise<unknown> = Promise.resolve();
      const send = (event: string, data: string) => {
        sending = sending.then(() => stream.writeSSE({ event, data })).catch(() => undefined);
      };
      // A research run can be quiet for longer than a phone waits for the next byte.
      const heartbeat = setInterval(() => send("ping", "{}"), DEFAULT_SSE_HEARTBEAT_MS);
      try {
        const report = await relayTake({ binary, take, limits, signal: phone.signal, onLine: (line) => send(line.type, line.json) });
        console.log(`[sotto] take ended: ${report.outcome}, ${Date.now() - started} ms, ${report.steps} steps`);
      } finally {
        running -= 1;
        clearInterval(heartbeat);
        await sending;
      }
    });
  });
}
