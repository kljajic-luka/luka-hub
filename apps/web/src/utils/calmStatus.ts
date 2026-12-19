// ADR 0066 decisions 2 and 17: the one status of the thread in view, shown in the slot on the
// message bar's top edge. Pure: no DOM, no timers.
import type { AgentActivityItem } from "../types.ts";
import { companionDoneText, companionFailedText } from "./companionEvents.ts";

export type CalmStatusKind = "idle" | "working" | "needs-you" | "done" | "failed" | "unreachable";

export interface CalmStatusInput {
  /**
   * The hub does not answer (ADR 0073 F64 A): its one line, from `reachLine`. It leads, because
   * every other status was read from the hub and may have changed since.
   */
  hub?: { text: string; announce: string } | null;
  streaming: boolean;
  activity: readonly AgentActivityItem[];
  /** The last run failed and nothing has replaced it. */
  hasError: boolean;
  /** The failure is one Luka can recover from (a limit, a full context): it waits for him. */
  errorRecoverable: boolean;
  /** Questions, a plan or an approval waiting for an answer. */
  pendingQuestions: number;
  /** The first waiting question, in its own words. */
  question?: string | null;
  /** A plan waits for approval and no question is open (S02: the hub's Needs you · plan). */
  planWaiting?: boolean;
  /** The engine that would build the waiting plan cannot run now (ADR 0075 F42): its name. */
  planHeld?: string | null;
  /** A Grok request is out and no reply is logged. */
  isPendingGrok: boolean;
  /** The run in view ended a moment ago. */
  recentlyFinished: boolean;
  changedFiles: number;
  /** An offer the Done status carries ("Save what we learned?"). */
  offer?: string | null;
}

export interface CalmStatus {
  kind: CalmStatusKind;
  /** What the slot shows. While a run works, the running step replaces it. */
  text: string;
  /** What a screen reader hears once, when the status becomes this. */
  announce: string;
  /** Behind a live step: what ended in other threads while Luka was away (slice 09). */
  extra?: string;
}

const IDLE: CalmStatus = { kind: "idle", text: "", announce: "" };
const PLAN_WAITING = "Plan waiting for your approval";
const QUESTION_MAX = 48;

/** One line of at most 48 characters. */
export function shortLine(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > QUESTION_MAX ? `${line.slice(0, QUESTION_MAX - 1).trimEnd()}…` : line;
}

/** "npm test failed" → "Failed · npm test"; "Could not read a.ts" keeps its words. */
export function calmFailedText(activity: readonly AgentActivityItem[]): string {
  const line = companionFailedText(activity as AgentActivityItem[]);
  if (line === "The run failed") return "Failed · Run stopped";
  return `Failed · ${line.replace(/ failed$/, "")}`;
}

/**
 * One status at a time, the most urgent first. A failure and a question stay until they are
 * resolved; working lasts as long as the run; done is the moment after it. Typing changes none
 * of them.
 */
export function calmStatus(input: CalmStatusInput): CalmStatus {
  if (input.hub) return { kind: "unreachable", text: input.hub.text, announce: input.hub.announce };
  if (input.streaming) return { kind: "working", text: "Working", announce: "Working" };
  if (input.hasError) {
    if (input.errorRecoverable) return { kind: "needs-you", text: "Needs you · Run paused", announce: "Needs you. The run paused." };
    const text = calmFailedText(input.activity);
    return { kind: "failed", text, announce: text.replace(" · ", ". ") };
  }
  if (input.pendingQuestions > 0) {
    const what = input.pendingQuestions > 1 ? `${input.pendingQuestions} questions` : shortLine(input.question ?? "") || "Answer to continue";
    return { kind: "needs-you", text: `Needs you · ${what}`, announce: `Needs you. ${what}` };
  }
  // Home, the sidebar and the push say the same words (apps/server/src/needsYou.ts).
  if (input.planWaiting && input.planHeld) {
    // Said once, as the bar says it: the plan cannot be built until the engine runs again.
    return { kind: "needs-you", text: `Needs you · Plan waits: ${input.planHeld} cannot run`, announce: `Needs you. The plan waits: ${input.planHeld} cannot run on the Mac.` };
  }
  if (input.planWaiting) return { kind: "needs-you", text: `Needs you · ${PLAN_WAITING}`, announce: `Needs you. ${PLAN_WAITING}` };
  if (input.isPendingGrok) return { kind: "working", text: "Waiting on Grok", announce: "Waiting on Grok" };
  if (input.recentlyFinished) {
    const done = companionDoneText(input.changedFiles);
    const text = input.offer ? `${done} · ${input.offer.replace(/^Done!?\s*/i, "")}` : done;
    return { kind: "done", text, announce: done.replace(" · ", ". ") };
  }
  return IDLE;
}
