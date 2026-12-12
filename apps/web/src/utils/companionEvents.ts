// What the companion can talk about (ADR 0048 decision 7, ADR 0049, report 5.5): the five
// real run events, each with its pill text built from the event itself. No word lists.
// Pure: LivingBuddy keeps the cursor and feeds the events to companionPolicy.
import type { AgentActivityItem } from "../types.ts";
import { deriveBuddyStep, stepGroup } from "./buddyVerbs.ts";
import type { CompanionEvent } from "./companionPolicy.ts";
import { unresolvedFailures } from "@luka-ai-hub/core/activity";
import { failedStepLine, stepPhrase } from "./turnAnatomy.ts";

export interface CompanionSnapshot {
  streaming: boolean;
  activity: readonly AgentActivityItem[];
  effort?: string;
  hasError: boolean;
  /** Questions or a plan waiting for Luka. */
  pendingQuestions: number;
  isPendingGrok: boolean;
  /** The run in view ended a moment ago. */
  recentlyFinished: boolean;
  changedFiles: number;
}

/** What the last snapshot looked like, so only changes become events. */
export interface CompanionCursor {
  streaming: boolean;
  /** The coarse step (look, think, edit, check…) last seen in this run. */
  group: string | null;
  needsYou: boolean;
  failed: boolean;
  done: boolean;
}

export const COMPANION_CURSOR_START: CompanionCursor = { streaming: false, group: null, needsYou: false, failed: false, done: false };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The step running now in plain words: "Reading auth.ts", "Running npm test", "Thinking". */
export function companionStepText(activity: readonly AgentActivityItem[]): string {
  for (let i = activity.length - 1; i >= 0; i -= 1) {
    const item = activity[i]!;
    if (item.kind === "thinking") return "Thinking";
    return stepPhrase(item);
  }
  return "Thinking";
}

export function companionDoneText(changedFiles: number): string {
  return changedFiles > 0 ? `Done · ${plural(changedFiles, "file")} changed` : "Done";
}

export function companionFailedText(activity: readonly AgentActivityItem[]): string {
  const failed = unresolvedFailures(activity).at(-1);
  return failed ? failedStepLine(failed) : "The run failed";
}

export function companionNeedsYouText(pendingQuestions: number): string {
  return pendingQuestions > 1 ? `Needs you · ${plural(pendingQuestions, "question")}` : "Needs you";
}

/** The cursor for a run that was already going when it came into view: nothing to announce. */
export function companionCursorFor(snap: CompanionSnapshot): CompanionCursor {
  return companionEvents(COMPANION_CURSOR_START, snap, 0).cursor;
}

export function companionEvents(prev: CompanionCursor, snap: CompanionSnapshot, now: number): { cursor: CompanionCursor; events: CompanionEvent[] } {
  const events: CompanionEvent[] = [];
  const needsYou = !snap.streaming && snap.pendingQuestions > 0;
  const failed = snap.hasError;
  const done = !snap.streaming && snap.recentlyFinished && !failed && !needsYou && !snap.isPendingGrok;
  const activity = snap.activity as AgentActivityItem[];
  const step = deriveBuddyStep({ streaming: snap.streaming, activity, effort: snap.effort, isPendingGrok: snap.isPendingGrok });
  const group = snap.streaming || snap.isPendingGrok ? stepGroup(step) : null;

  if (snap.streaming && !prev.streaming) events.push({ kind: "started", at: now, text: "On it" });
  if (failed && !prev.failed) events.push({ kind: "failed", at: now, text: companionFailedText(activity) });
  if (needsYou && !prev.needsYou) events.push({ kind: "needs-you", at: now, text: companionNeedsYouText(snap.pendingQuestions) });
  if (done && !prev.done) events.push({ kind: "done", at: now, text: companionDoneText(snap.changedFiles) });
  // A change of step inside a run. The first step rides on "On it".
  if (group && group !== prev.group && !failed && !(snap.streaming && !prev.streaming)) {
    events.push({ kind: "phase", at: now, phase: group, text: group === "waiting-grok" ? "Waiting on Grok" : companionStepText(activity) });
  }
  return { cursor: { streaming: snap.streaming, group, needsYou, failed, done }, events };
}
