/**
 * What the iPhone's run Live Activity shows (ADR 0048 F6). The Lock Screen has room for one
 * thread: one that just stopped to ask Luka something beats a working one, and the thread
 * already on show stays until it is over. Only threads seen running since the page loaded
 * count, so an old question does not start one. `RunActivityController.swift` draws it.
 *
 * Anyone can read a Lock Screen, so it carries the title, the project, the step and the time,
 * and never prompt text, code or the question itself.
 */
import type { RunSnapshot } from "../types.ts";
import type { StatusQueues } from "./needsYou.ts";
import type { SidebarRow } from "./sidebarGroups.ts";

/** The iPhone app fires this while it is off screen and iOS still lets it run. */
export const POLL_RUNS_EVENT = "luka-poll-runs";

export interface RunActivity {
  threadId: string;
  title: string;
  project: string;
  step: string;
  phase: "working" | "needs-you" | "done" | "failed";
  /** When this phase began: the run's start, or when the thread stopped to ask. */
  sinceMs: number;
  /** How long the run took, once it is over. */
  workedMs?: number;
}

export interface RunActivityMemory {
  /** Threads seen running since the page loaded, with the run's start. */
  seen: ReadonlyMap<string, number>;
  shown: RunActivity | null;
}

export const EMPTY_RUN_ACTIVITY: RunActivityMemory = { seen: new Map(), shown: null };

interface Input {
  queues: StatusQueues;
  runs: readonly RunSnapshot[];
  /** The state of a thread that is in neither queue. */
  stateOf: (threadId: string) => SidebarRow["state"];
  projectName: (workspaceId: string) => string;
  now: number;
}

const MAX_STEP = 80;
/** Punctuation and shapes that plain words don't have: code, commands, paths, links. */
const CODE_LIKE = /[`{}<>=;$|\\_/]|\(\)|::|--|\w\.\w/;

/**
 * The step in words fit for a Lock Screen: the plan's current item when it is plain words,
 * else the kind of work. The agent's own sentences are left out; they quote code and prompts.
 */
export function lockScreenStep(run: RunSnapshot | undefined): string {
  const item = run?.todos?.find((t) => t.status === "in_progress");
  const plan = (item?.activeForm || item?.content || "").replace(/\s+/g, " ").trim();
  if (plan && plan.length <= MAX_STEP && !CODE_LIKE.test(plan)) return plan;
  const step = run?.latestStep;
  if (!step) return "Working";
  if (step.kind === "thinking") return "Thinking";
  // The tool's name only: what follows can be a path or a command.
  const tool = step.title.trim().split(/[\s:(]/, 1)[0]!.toLowerCase();
  if (/grep|glob|search|find|fetch/.test(tool)) return "Searching";
  if (/edit|write|create|patch|replace/.test(tool)) return "Editing files";
  if (/read|view|list|^ls$|open|outline/.test(tool)) return "Reading files";
  if (/bash|shell|command|terminal|exec/.test(tool)) return "Running a command";
  return "Working";
}

/** Until a thread is named, its title is the start of the prompt (ADR 0038). */
function lockScreenTitle(row: SidebarRow): string {
  return row.thread.titleSource === "prompt" ? "New thread" : row.thread.title;
}

export function nextRunActivity(memory: RunActivityMemory, input: Input): RunActivityMemory {
  const { queues, now } = input;
  const seen = new Map(memory.seen);
  for (const row of queues.running) seen.set(row.thread.id, Date.parse(row.since) || now);

  const keep = (rows: readonly SidebarRow[]) => rows.find((r) => r.thread.id === memory.shown?.threadId) ?? rows[0];
  const row = keep(queues.needsYou.filter((r) => seen.has(r.thread.id))) ?? keep(queues.running);
  if (row) {
    const asks = row.state === "needs-you";
    return {
      seen,
      shown: {
        threadId: row.thread.id,
        title: lockScreenTitle(row),
        project: input.projectName(row.thread.workspaceId),
        step: asks ? "Waiting for you" : lockScreenStep(input.runs.find((r) => r.threadId === row.thread.id && r.status === "running")),
        phase: asks ? "needs-you" : "working",
        sinceMs: Date.parse(row.since) || now
      }
    };
  }

  // Nothing is live: the one on show ends once, with how it went.
  const last = memory.shown;
  if (!last || last.phase === "done" || last.phase === "failed") return { seen, shown: last };
  const failed = input.stateOf(last.threadId) === "error";
  return {
    seen,
    shown: {
      ...last,
      phase: failed ? "failed" : "done",
      step: failed ? "Stopped with an error" : "Finished",
      workedMs: Math.max(0, now - (seen.get(last.threadId) ?? last.sinceMs))
    }
  };
}

type ShellWindow = { webkit?: { messageHandlers?: Record<string, { postMessage(body: unknown): unknown } | undefined> } };

/** Sends it to the iPhone app; a browser and the Mac have no Live Activity. */
export function postRunActivity(activity: RunActivity | null, win: ShellWindow | undefined = typeof window === "undefined" ? undefined : (window as ShellWindow)): void {
  try {
    void win?.webkit?.messageHandlers?.lukaApp?.postMessage({ cmd: "runActivity", activity });
  } catch {
    // An older app ignores it.
  }
}
