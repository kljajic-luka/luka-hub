import type { Context } from "hono";
import { streamSSE } from "hono/streaming";

export interface RunStreamSource {
  get(runId: string): { status: string; lastSeq: number; userMessageId?: string | null } | undefined;
  subscribe(
    runId: string,
    afterSeq: number,
    listener: (record: { seq: number; event: string; data: string } | null) => void
  ): () => void;
}

export const DEFAULT_SSE_HEARTBEAT_MS = 15_000;

/**
 * Streams a detached run to one client: replays events after `afterSeq`, then live
 * events, with heartbeats. A client disconnect only unsubscribes; the run continues.
 */
export function pipeRunToSSE(
  c: Context,
  runs: RunStreamSource,
  runId: string,
  afterSeq: number,
  heartbeatMs = DEFAULT_SSE_HEARTBEAT_MS
): Response {
  return streamSSE(c, async (stream) => {
    const snapshot = runs.get(runId);
    await stream.writeSSE({
      event: "run",
      data: JSON.stringify({
        runId,
        status: snapshot?.status ?? "unknown",
        lastSeq: snapshot?.lastSeq ?? 0,
        ...(snapshot?.userMessageId ? { userMessageId: snapshot.userMessageId } : {})
      })
    });
    if (!snapshot) {
      await stream.writeSSE({ event: "end", data: JSON.stringify({ runId, status: "unknown" }) });
      return;
    }
    await new Promise<void>((resolve) => {
      let writing: Promise<unknown> = Promise.resolve();
      let endSent = false;
      const heartbeat = setInterval(() => {
        writing = writing
          .then(() => stream.writeSSE({ event: "ping", data: "{}" }))
          .catch(() => undefined);
      }, heartbeatMs);
      const finish = (emitEndIfMissing: boolean) => {
        clearInterval(heartbeat);
        if (emitEndIfMissing && !endSent) {
          endSent = true;
          const latest = runs.get(runId);
          if (latest && latest.status !== "running") {
            writing = writing
              .then(() =>
                stream.writeSSE({
                  event: "end",
                  data: JSON.stringify({ runId, status: latest.status })
                })
              )
              .catch(() => undefined);
          }
        }
        void writing.finally(() => resolve());
      };
      const unsubscribe = runs.subscribe(runId, afterSeq, (rec) => {
        if (!rec) {
          finish(true);
          return;
        }
        if (rec.event === "end") endSent = true;
        writing = writing
          .then(() => stream.writeSSE({ event: rec.event, data: rec.data, id: String(rec.seq) }))
          .catch(() => undefined);
      });
      stream.onAbort(() => {
        unsubscribe();
        finish(false);
      });
    });
  });
}
