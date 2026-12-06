import { randomUUID } from "node:crypto";

/**
 * Server-side agent runs that outlive the HTTP request that started them.
 *
 * iOS suspends Safari/PWA network connections on screen lock or app switch. If the
 * agent were tied to the SSE request, every lock would kill a half-finished edit.
 * A run keeps executing on the server, buffers its events, persists its result when
 * done, and lets any client re-attach and replay from the last event it saw.
 */

export type RunStatus = "running" | "done" | "error" | "cancelled";

export interface RunEventRecord {
  seq: number;
  event: string;
  data: string;
  ts?: number;
}

export interface RunMeta {
  threadId?: string | null;
  workspaceId: string;
  agent: string;
}

export interface RunSnapshot extends RunMeta {
  id: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  lastSeq: number;
}

type Listener = (ev: RunEventRecord | null) => void;

export type RunExecutor = (
  emit: (event: string, data: unknown) => void,
  signal: AbortSignal
) => Promise<void>;

const MAX_EVENTS_PER_RUN = 5000;

class AgentRun {
  readonly id = randomUUID();
  readonly startedAt = new Date().toISOString();
  readonly controller = new AbortController();
  readonly events: RunEventRecord[] = [];
  readonly listeners = new Set<Listener>();
  status: RunStatus = "running";
  finishedAt?: string;
  private seq = 0;

  constructor(readonly meta: RunMeta) {}

  emit(event: string, data: unknown): void {
    this.seq += 1;
    const rec: RunEventRecord = {
      seq: this.seq,
      event,
      data: typeof data === "string" ? data : JSON.stringify(data),
      ts: Date.now()
    };
    this.events.push(rec);
    if (this.events.length > MAX_EVENTS_PER_RUN) {
      // Keep event 0 (route), latest context snapshot (if dropped), and most recent tail.
      const dropped = this.events.splice(1, this.events.length - MAX_EVENTS_PER_RUN);
      for (let i = dropped.length - 1; i >= 0; i -= 1) {
        if (dropped[i].event === "context") {
          if (!this.events.some((e) => e.event === "context")) {
            this.events.splice(1, 0, dropped[i]);
            this.events.splice(2, 1);
          }
          break;
        }
      }
    }
    for (const listener of this.listeners) listener(rec);
  }

  finish(status: RunStatus): void {
    if (this.status !== "running") return;
    this.status = status;
    this.finishedAt = new Date().toISOString();
    this.emit("end", { runId: this.id, status });
    for (const listener of this.listeners) listener(null);
    this.listeners.clear();
  }

  get lastSeq(): number {
    return this.seq;
  }

  snapshot(): RunSnapshot {
    return {
      id: this.id,
      ...this.meta,
      status: this.status,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      lastSeq: this.seq
    };
  }
}

export class RunManager {
  private readonly runs = new Map<string, AgentRun>();
  private readonly reservedThreads = new Set<string>();

  constructor(private readonly retainFinishedMs = 15 * 60 * 1000) {}

  /** Synchronously reserves a thread before pre-run awaits to block duplicate concurrent runs. */
  tryReserveThread(threadId: string): boolean {
    if (this.reservedThreads.has(threadId) || this.activeForThread(threadId)) {
      return false;
    }
    this.reservedThreads.add(threadId);
    return true;
  }

  /** Releases an earlier pre-run reservation. */
  releaseReservation(threadId: string): void {
    this.reservedThreads.delete(threadId);
  }

  /** Starts `executor` detached from any client connection. */
  start(meta: RunMeta, executor: RunExecutor): RunSnapshot {
    this.prune();
    if (meta.threadId) {
      this.reservedThreads.delete(meta.threadId);
    }
    const run = new AgentRun(meta);
    this.runs.set(run.id, run);
    void (async () => {
      try {
        await executor((event, data) => run.emit(event, data), run.controller.signal);
        run.finish(run.controller.signal.aborted ? "cancelled" : "done");
      } catch (err) {
        run.emit("error", {
          type: "error",
          agent: meta.agent,
          error: err instanceof Error ? err.message : "Run failed"
        });
        run.finish(run.controller.signal.aborted ? "cancelled" : "error");
      }
    })();
    return run.snapshot();
  }

  get(id: string): RunSnapshot | undefined {
    return this.runs.get(id)?.snapshot();
  }

  activeForThread(threadId: string): RunSnapshot | undefined {
    for (const run of this.runs.values()) {
      if (run.status === "running" && run.meta.threadId === threadId) return run.snapshot();
    }
    return undefined;
  }

  /** Returns snapshots of every currently running agent task. */
  listActive(): RunSnapshot[] {
    this.prune();
    const active: RunSnapshot[] = [];
    for (const run of this.runs.values()) {
      if (run.status === "running") active.push(run.snapshot());
    }
    return active;
  }

  /** Returns a shallow copy of the buffered events for a run. */
  getEvents(id: string): RunEventRecord[] {
    const run = this.runs.get(id);
    return run ? [...run.events] : [];
  }

  cancel(id: string): boolean {
    const run = this.runs.get(id);
    if (!run || run.status !== "running") return false;
    run.controller.abort();
    return true;
  }

  /**
   * Replays buffered events after `afterSeq`, then streams live ones. `onEvent(null)`
   * signals the run has ended. Returns an unsubscribe function (does NOT cancel the run).
   */
  subscribe(id: string, afterSeq: number, onEvent: Listener): () => void {
    const run = this.runs.get(id);
    if (!run) {
      onEvent(null);
      return () => undefined;
    }
    for (const rec of run.events) {
      if (rec.seq > afterSeq) onEvent(rec);
    }
    if (run.status !== "running") {
      onEvent(null);
      return () => undefined;
    }
    run.listeners.add(onEvent);
    return () => {
      run.listeners.delete(onEvent);
    };
  }

  private prune(): void {
    const cutoff = Date.now() - this.retainFinishedMs;
    for (const [id, run] of this.runs) {
      if (run.status !== "running" && run.finishedAt && Date.parse(run.finishedAt) < cutoff) {
        this.runs.delete(id);
      }
    }
  }
}
