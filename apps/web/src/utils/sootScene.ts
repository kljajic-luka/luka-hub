import { checkName, classifyStep, isBackgroundWait, unresolvedFailures } from "@luka-ai-hub/core/activity";
import { type CiCheck, type CiEvidence, ciPhrase, type CiState } from "@luka-ai-hub/core/ciEvidence";
import type { AgentActivityItem, MessageMetadata } from "../types.ts";

/**
 * Which scene Soot plays under a live reply (ADR 0078). Pure: it reads the same confirmed evidence
 * as the action line and nothing else. No prose, no thinking text, no elapsed time.
 *
 * A scene has two names. `subject` is what it is about (one tool call, one wait): the same subject
 * is the same scene going on. `event` is the thing that just happened to it, and each event moves
 * Soot at most once, however often the page draws it again.
 */
export type SceneKind =
  | "read" | "edit" | "build" | "terminal" | "ci" | "background" | "needs" | "success" | "working" | "quiet" | "lost";

export interface SootScene {
  kind: SceneKind;
  subject: string;
  event: string;
  /** Background only: news about a job, not the start of the wait. */
  update?: boolean;
  ci?: CiEvidence;
}

const settledCheck = (state: CiState) => state !== "queued" && state !== "running" && state !== "unknown";

/** Where the wait stands: the first check that is not over, or the failed one. */
export function ciPosition(checks: readonly CiCheck[]): number {
  const failed = checks.findIndex((check) => check.state === "failed");
  if (failed >= 0) return failed;
  const open = checks.findIndex((check) => !settledCheck(check.state));
  return open >= 0 ? open : checks.length;
}

function ciScene(ci: CiEvidence): SootScene {
  return { kind: "ci", subject: ci.toolId, event: `${ci.toolId}:${ci.key ?? ""}:${ciPosition(ci.checks)}:${ci.state}`, ci };
}

function toolScene(item: AgentActivityItem, meta: MessageMetadata): SootScene {
  const subject = item.id ?? `${item.title}:${item.detail ?? ""}`;
  if (item.id !== undefined && meta.ci?.toolId === item.id) return ciScene(meta.ci);
  if (isBackgroundWait(item)) return { kind: "background", subject, event: `${subject}:start` };
  const step = classifyStep(item);
  if (step === "edit") return { kind: "edit", subject, event: `${subject}:start` };
  if (step === "read" || step === "search" || step === "web") return { kind: "read", subject, event: `${subject}:start` };
  if (step !== "command") return { kind: "working", subject: "working", event: "working" };
  if (checkName(item) === "Build") return { kind: "build", subject, event: `${subject}:start` };
  // Only output the engine reported for this very command is a reason to run.
  const bursts = item.id !== undefined && meta.outputToolId === item.id ? meta.outputCount ?? 0 : 0;
  return { kind: "terminal", subject, event: bursts ? `${subject}:output:${bursts}` : `${subject}:start` };
}

/**
 * The scene of a running turn, or null before its first action. `current` is the one tool in the
 * foreground; with none running, the last one that finished keeps its place.
 */
export function liveScene(meta: MessageMetadata, current: AgentActivityItem | null): SootScene | null {
  if (current) return toolScene(current, meta);
  if (meta.backgroundJobs) {
    const updates = meta.backgroundUpdates ?? 1;
    return { kind: "background", subject: "jobs", event: `jobs:${updates}`, update: updates > 1 };
  }
  if (meta.lastModelEvent === "thinking" || meta.lastModelEvent === "todos") return { kind: "working", subject: "working", event: "working" };
  const tools = (meta.activity ?? []).filter((item) => item.kind === "tool");
  const last = (meta.lastToolId ? tools.find((item) => item.id === meta.lastToolId) : undefined) ?? tools.at(-1);
  return last ? toolScene(last, meta) : null;
}

/** The events that were already there when the slot opened: after a reload, a thread switch or a replay. */
export function earlierEvents(meta: MessageMetadata, scene: SootScene | null): ReadonlySet<string> {
  const events = new Set((meta.activity ?? []).flatMap((item) => (item.id === undefined ? [] : [`${item.id}:start`])));
  if (scene) events.add(scene.event);
  return events;
}

/** What replaces a scene whose evidence has gone quiet. A confirmed background job stays one. */
export function ageScene(scene: SootScene | null, age: { lost: boolean; stalled: boolean }): SootScene | null {
  if (age.lost) return { kind: "lost", subject: "lost", event: "lost" };
  if (age.stalled && scene?.kind !== "background") return { kind: "quiet", subject: "quiet", event: "quiet" };
  return scene;
}

/** May this event move Soot? A stage of CI must really have advanced; a failure never bounces. */
export function sceneMoves(previous: SootScene | null, next: SootScene): boolean {
  switch (next.kind) {
    case "working":
    case "quiet":
    case "lost": return false;
    case "ci": {
      const before = previous?.kind === "ci" ? previous.ci! : undefined;
      const now = next.ci!;
      return Boolean(before?.key && before.key === now.key && before.toolId === now.toolId && now.state !== "failed" &&
        ciPosition(now.checks) > ciPosition(before.checks));
    }
    default: return true;
  }
}

export interface TurnVerdict {
  scene: SootScene;
  label: string;
  note: string;
  tone: "success" | "danger" | null;
}

/**
 * What stays in the slot when the turn is over: a question that waits for Luka, checks that really
 * passed, or CI that is still open or failed. Everything else ends as it always did.
 */
export function turnVerdict(id: string, meta: MessageMetadata, waits: "question" | "plan" | null, hubChecks = false): TurnVerdict | null {
  if (meta.error || meta.interrupted || meta.cancelled || meta.pending) return null;
  if (waits) return { scene: { kind: "needs", subject: id, event: `${id}:needs` }, label: "Needs you", note: waits === "plan" ? "Plan waiting for your approval" : "Paused until you answer", tone: null };
  if (meta.questions?.length) return null;
  const ci = meta.ci && { ...meta.ci, ended: true };
  if (ci && ci.state !== "passed") {
    const { action, note } = ciPhrase(ci);
    return { scene: ciScene(ci), label: action, note, tone: ci.state === "failed" ? "danger" : null };
  }
  const checks = meta.runSummary?.checks ?? [];
  if (checks.some((check) => check.status !== "passed") || unresolvedFailures(meta.activity ?? []).some((item) => checkName(item))) return null;
  // In a folder of its own the hub runs the check and says so: an engine's own run is no verdict there.
  if (!ci && (hubChecks || !checks.length)) return null;
  const local = [...new Set(checks.map((check) => check.label))].join(", ");
  return {
    scene: { kind: "success", subject: id, event: `${id}:passed` },
    label: ci ? ciPhrase(ci).action : "Checks passed",
    note: ci ? ciPhrase(ci).note : local,
    tone: "success"
  };
}
