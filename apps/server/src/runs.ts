import { replyProgress, trimActivity, type ReplyProgress } from "@luka-ai-hub/core/activity";
import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { randomUUID } from "node:crypto";
import {
  acceptCi,
  appendProgressText,
  finalTurnText,
  parseCi,
  type AgentActivityItem,
  type CiEvidence,
  type ContextWindowUsage,
  type PlanTodoItem
} from "@luka-ai-hub/core";
import type { RunOutputRecord } from "./db.js";
import type { InteractiveQuestion } from "./distill.js";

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
  /** The id the caller already used for this turn (checkpoints, refs). Missing: a new one. */
  id?: string;
  threadId?: string | null;
  workspaceId: string;
  agent: string;
  userMessageId?: string | null;
}

export interface RunNarrationEntry {
  text: string;
  phase?: string;
  at: string;
}

export interface RunAccumulatedState {
  progress?: ReplyProgress;
  partialText: string;
  activity: AgentActivityItem[];
  model?: string;
  effort?: string;
  contextUsage?: ContextWindowUsage;
  worktreeBranch?: string;
  gitDirty?: boolean;
  pending?: boolean;
  error?: string;
  done?: boolean;
  messageId?: string;
  outputs?: RunOutputRecord[];
  /** Set when the run has more files than `outputs` names (ADR 0082). */
  outputTotals?: OutputTotals;
  questions?: InteractiveQuestion[];
  narrations?: RunNarrationEntry[];
  todos?: PlanTodoItem[];
  /** What was really seen of this run's latest CI wait (ADR 0078). */
  ci?: CiEvidence;
}

export interface RunSnapshot extends RunMeta {
  id: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  lastSeq: number;
  latestNarration?: RunNarrationEntry;
  latestStep?: { kind: "thinking" | "tool"; title: string; detail?: string };
  todos?: PlanTodoItem[];
}

export interface RunSnapshotWithState extends RunSnapshot {
  state: RunAccumulatedState;
}

/**
 * Updates an activity list in place from a `thinking` or `tool` event while keeping
 * rolling bounds so long tool-heavy runs stay compact.
 */
export function upsertRunActivity(
  list: AgentActivityItem[],
  ev: {
    type?: string;
    text?: string;
    toolId?: string;
    toolDetail?: string;
    toolStatus?: string;
    toolDurationMs?: number;
    toolOutput?: string;
  },
  maxItems = 200,
  now = Date.now()
): void {
  if (ev.type === "thinking" && ev.text) {
    const last = list[list.length - 1];
    if (last && last.kind === "thinking") {
      if (last.title.length < 1600) {
        last.title = `${last.title}${ev.text}`.slice(0, 1600);
      }
      // ADR 0048 C1: "Thought for Ns" is the span from the first to the last thinking chunk.
      if (typeof last.startedAt === "number") last.durationMs = Math.max(0, now - last.startedAt);
      return;
    }
    list.push({ kind: "thinking", title: ev.text.slice(0, 1600), startedAt: now });
    trimActivity(list, maxItems);
    return;
  }

  if (ev.type === "tool") {
    const title = ev.text ?? "";
    const status =
      ev.toolStatus === "running" || ev.toolStatus === "done" || ev.toolStatus === "error"
        ? ev.toolStatus
        : undefined;
    if (status === "done" || status === "error") {
      let matchIdx = -1;
      if (ev.toolId) {
        matchIdx = list.findIndex((a) => a.kind === "tool" && a.id === ev.toolId);
      } else if (title && title !== "tool_result") {
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (list[i]!.kind === "tool" && list[i]!.title === title && list[i]!.status === "running") {
            matchIdx = i;
            break;
          }
        }
      }
      if (matchIdx >= 0) {
        list[matchIdx] = {
          ...list[matchIdx]!,
          status,
          ...(ev.toolDurationMs !== undefined ? { durationMs: ev.toolDurationMs } : {}),
          ...(ev.toolOutput ? { outputPreview: ev.toolOutput } : {})
        };
        return;
      }
    }
    if (!title || title === "tool_result") return;
    // The engine said "running" again for a step that is already listed. A finished one stays finished.
    if (ev.toolId && list.some((a) => a.kind === "tool" && a.id === ev.toolId)) return;
    list.push({
      ...(ev.toolId ? { id: ev.toolId } : {}),
      kind: "tool",
      title,
      ...(ev.toolDetail ? { detail: ev.toolDetail } : {}),
      status: status ?? "running",
      ...(ev.toolDurationMs !== undefined ? { durationMs: ev.toolDurationMs } : {}),
      ...(ev.toolOutput ? { outputPreview: ev.toolOutput } : {})
    });
    trimActivity(list, maxItems);
  }
}

function parseContextUsagePayload(raw: unknown): ContextWindowUsage | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const u = raw as Record<string, unknown>;
  if (typeof u.usedTokens !== "number" || !Number.isFinite(u.usedTokens)) return undefined;
  return {
    usedTokens: u.usedTokens,
    ...(typeof u.contextWindow === "number" && u.contextWindow > 0 ? { contextWindow: u.contextWindow } : {}),
    ...(typeof u.outputTokens === "number" ? { outputTokens: u.outputTokens } : {}),
    ...(typeof u.cacheReadTokens === "number" ? { cacheReadTokens: u.cacheReadTokens } : {}),
    ...(typeof u.cacheCreationTokens === "number" ? { cacheCreationTokens: u.cacheCreationTokens } : {}),
    ...(typeof u.model === "string" && u.model ? { model: u.model } : {}),
    source: typeof u.source === "string" && u.source ? u.source : "unknown"
  };
}

type Listener = (ev: RunEventRecord | null) => void;

export type RunExecutor = (
  emit: (event: string, data: unknown) => void,
  signal: AbortSignal
) => Promise<void>;

const MAX_EVENTS_PER_RUN = 5000;

class AgentRun {
  readonly id: string;
  readonly startedAt = new Date().toISOString();
  readonly controller = new AbortController();
  readonly events: RunEventRecord[] = [];
  readonly listeners = new Set<Listener>();
  status: RunStatus = "running";
  finishedAt?: string;
  private seq = 0;
  private progressText = "";
  private doneText: string | undefined;
  private pendingText: string | undefined;
  private readonly state: RunAccumulatedState = {
    partialText: "",
    activity: []
  };

  constructor(readonly meta: RunMeta) {
    this.id = meta.id ?? randomUUID();
  }

  emit(event: string, data: unknown): void {
    this.seq += 1;
    const rawStr = typeof data === "string" ? data : JSON.stringify(data);
    this.updateState(event, data, rawStr);
    const rec: RunEventRecord = {
      seq: this.seq,
      event,
      data: rawStr,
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

  private updateState(event: string, data: unknown, rawStr: string): void {
    let payload: Record<string, unknown> | undefined;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      payload = data as Record<string, unknown>;
    } else if (typeof data === "string") {
      try {
        const parsed = JSON.parse(rawStr) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          payload = parsed as Record<string, unknown>;
        }
      } catch {
        payload = undefined;
      }
    }
    if (!payload) return;

    const update = replyProgress(this.state.progress, event, payload, Date.now(), this.state.partialText.length);
    if (update) this.state.progress = { ...this.state.progress, ...update };

    const ctx = parseContextUsagePayload(payload.contextUsage);
    if (ctx) {
      this.state.contextUsage = ctx;
      if (ctx.model) this.state.model = ctx.model;
    }

    switch (event) {
      case "route":
      case "start": {
        if (typeof payload.model === "string" && payload.model) this.state.model = payload.model;
        if (typeof payload.effort === "string" && payload.effort) this.state.effort = payload.effort;
        if (typeof payload.worktreeBranch === "string" && payload.worktreeBranch) {
          this.state.worktreeBranch = payload.worktreeBranch;
        }
        break;
      }
      case "git_dirty": {
        this.state.gitDirty = true;
        break;
      }
      case "narration": {
        const text = typeof payload.text === "string" ? payload.text.trim() : "";
        if (text) {
          const entry: RunNarrationEntry = {
            text,
            ...(typeof payload.phase === "string" && payload.phase ? { phase: payload.phase } : {}),
            at: typeof payload.at === "string" && payload.at ? payload.at : new Date().toISOString()
          };
          const list = this.state.narrations ?? [];
          list.push(entry);
          if (list.length > 12) list.splice(0, list.length - 12);
          this.state.narrations = list;
        }
        break;
      }
      case "ci": {
        const ci = parseCi(payload);
        if (ci) this.state.ci = acceptCi(this.state.ci, ci);
        break;
      }
      case "todos": {
        if (Array.isArray(payload.todos)) {
          this.state.todos = payload.todos as PlanTodoItem[];
        }
        break;
      }
      case "thinking":
      case "tool": {
        upsertRunActivity(this.state.activity, {
          type: event,
          text: typeof payload.text === "string" ? payload.text : undefined,
          toolId: typeof payload.toolId === "string" ? payload.toolId : undefined,
          toolDetail: typeof payload.toolDetail === "string" ? payload.toolDetail : undefined,
          toolStatus: typeof payload.toolStatus === "string" ? payload.toolStatus : undefined,
          toolDurationMs: typeof payload.toolDurationMs === "number" ? payload.toolDurationMs : undefined,
          toolOutput: typeof payload.toolOutput === "string" ? payload.toolOutput : undefined
        });
        break;
      }
      case "delta":
      case "message": {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (text) {
          this.progressText = appendProgressText(this.progressText, { type: event, text });
          this.state.partialText = finalTurnText(this.progressText, this.doneText) || this.pendingText || "";
        }
        break;
      }
      case "pending": {
        this.state.pending = true;
        if (typeof payload.text === "string" && payload.text) {
          this.pendingText = payload.text;
          this.state.partialText = finalTurnText(this.progressText, this.doneText) || this.pendingText || "";
        }
        break;
      }
      case "error": {
        if (typeof payload.error === "string" && payload.error) {
          this.state.error = payload.error;
        }
        break;
      }
      case "outputs": {
        this.keepOutputs(payload);
        break;
      }
      case "done": {
        this.state.done = true;
        if (typeof payload.model === "string" && payload.model) this.state.model = payload.model;
        if (typeof payload.effort === "string" && payload.effort) this.state.effort = payload.effort;
        if (typeof payload.messageId === "string" && payload.messageId) {
          this.state.messageId = payload.messageId;
        }
        this.keepOutputs(payload);
        if (Array.isArray(payload.questions)) {
          this.state.questions = payload.questions as InteractiveQuestion[];
        }
        if (typeof payload.text === "string" && payload.text.trim()) {
          this.doneText = payload.text;
          this.state.partialText = payload.text;
        }
        break;
      }
      default:
        break;
    }
  }

  private keepOutputs(payload: Record<string, unknown>): void {
    if (!Array.isArray(payload.outputs)) return;
    this.state.outputs = payload.outputs as RunOutputRecord[];
    this.state.outputTotals = payload.outputTotals as OutputTotals | undefined;
  }

  finish(status: RunStatus): void {
    if (this.status !== "running") return;
    // A run that ended without its final files keeps the ready ones. Names alone go.
    if (this.state.outputs?.some(o => o.generating)) this.emit("outputs", { outputs: this.state.outputs.filter(o => !o.generating) });
    this.status = status;
    delete this.state.progress;
    this.finishedAt = new Date().toISOString();
    this.emit("end", { runId: this.id, status });
    for (const listener of this.listeners) listener(null);
    this.listeners.clear();
  }

  get lastSeq(): number {
    return this.seq;
  }

  snapshot(): RunSnapshot {
    const latestNarration = this.state.narrations?.[this.state.narrations.length - 1];
    const lastAct = this.state.activity[this.state.activity.length - 1];
    return {
      ...this.meta,
      id: this.id,
      status: this.status,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      lastSeq: this.seq,
      ...(latestNarration ? { latestNarration: { ...latestNarration } } : {}),
      ...(lastAct
        ? {
            latestStep: {
              kind: lastAct.kind,
              title: lastAct.title,
              ...(lastAct.detail ? { detail: lastAct.detail } : {})
            }
          }
        : {}),
      ...(this.state.todos && this.state.todos.length > 0 ? { todos: this.state.todos } : {})
    };
  }

  snapshotWithState(): RunSnapshotWithState {
    return {
      ...this.snapshot(),
      state: {
        ...this.state,
        activity: this.state.activity.map((item) => ({ ...item })),
        ...(this.state.contextUsage ? { contextUsage: { ...this.state.contextUsage } } : {}),
        ...(this.state.outputs ? { outputs: [...this.state.outputs] } : {}),
        ...(this.state.questions ? { questions: [...this.state.questions] } : {}),
        ...(this.state.narrations ? { narrations: this.state.narrations.map((n) => ({ ...n })) } : {})
      }
    };
  }
}

/** A thread run started or ended (ADR 0048 A5: the thread status follows these). */
export type RunLifecycleEvent =
  | { phase: "start"; threadId: string; runId: string; startedAt: string }
  | { phase: "end"; threadId: string; runId: string; startedAt: string; status: Exclude<RunStatus, "running"> };

export class RunManager {
  private readonly runs = new Map<string, AgentRun>();
  private readonly reservedThreads = new Set<string>();
  private readonly lifecycleListeners = new Set<(event: RunLifecycleEvent) => void>();

  constructor(private readonly retainFinishedMs = 15 * 60 * 1000) {}

  /** Called on every thread run's start and end; a listener that throws never breaks the run. */
  onLifecycle(listener: (event: RunLifecycleEvent) => void): () => void {
    this.lifecycleListeners.add(listener);
    return () => this.lifecycleListeners.delete(listener);
  }

  private notifyLifecycle(event: RunLifecycleEvent): void {
    for (const listener of this.lifecycleListeners) {
      try {
        listener(event);
      } catch {
        // Status bookkeeping must not fail a run.
      }
    }
  }

  /** Synchronously reserves a thread before pre-run awaits to block duplicate concurrent runs. */
  tryReserveThread(threadId: string): boolean {
    if (this.reservedThreads.has(threadId) || this.activeForThread(threadId)) {
      return false;
    }
    this.reservedThreads.add(threadId);
    return true;
  }

  /** True while a run is active in the thread or one is about to start. */
  isThreadBusy(threadId: string): boolean {
    return this.reservedThreads.has(threadId) || Boolean(this.activeForThread(threadId));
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
    const threadId = meta.threadId;
    const startedAt = run.startedAt;
    if (threadId) this.notifyLifecycle({ phase: "start", threadId, runId: run.id, startedAt });
    const end = (status: Exclude<RunStatus, "running">) => {
      run.finish(status);
      if (threadId) this.notifyLifecycle({ phase: "end", threadId, runId: run.id, startedAt, status });
    };
    void (async () => {
      try {
        await executor((event, data) => run.emit(event, data), run.controller.signal);
        end(run.controller.signal.aborted ? "cancelled" : "done");
      } catch (err) {
        run.emit("error", {
          type: "error",
          agent: meta.agent,
          error: err instanceof Error ? err.message : "Run failed"
        });
        end(run.controller.signal.aborted ? "cancelled" : "error");
      }
    })();
    return run.snapshot();
  }

  get(id: string): RunSnapshot | undefined {
    return this.runs.get(id)?.snapshot();
  }

  getWithState(id: string): RunSnapshotWithState | undefined {
    return this.runs.get(id)?.snapshotWithState();
  }

  activeForThread(threadId: string): RunSnapshot | undefined {
    for (const run of this.runs.values()) {
      if (run.status === "running" && run.meta.threadId === threadId) return run.snapshot();
    }
    return undefined;
  }

  activeForThreadWithState(threadId: string): RunSnapshotWithState | undefined {
    for (const run of this.runs.values()) {
      if (run.status === "running" && run.meta.threadId === threadId) {
        return run.snapshotWithState();
      }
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

  /** How many clients are following this run right now (open thread views). */
  listenerCount(id: string): number {
    return this.runs.get(id)?.listeners.size ?? 0;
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
