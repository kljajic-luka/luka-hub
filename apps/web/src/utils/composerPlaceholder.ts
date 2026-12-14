import { laneLabel } from "./autoRunSupervisor.ts";

/**
 * The composer's placeholder, shared by the web field and the iPhone app's native one
 * (ADR 0048 F4). `touch` drops the keyboard hints a phone can't use.
 */
export interface ComposerPlaceholderInput {
  /** The thread belongs to an auto-run: the composer steers it. */
  autoRun: null | { loaded: false } | { loaded: true; canSteer: boolean; steerPlaceholder: string; status: string; slot: number };
  busy: boolean;
  persona: boolean;
  agentName: string;
  editMode: boolean;
  workspaceName: string;
  touch?: boolean;
  /** The calm bar is one row beside its controls: short hints that fit it (ADR 0066 slice 05). */
  calm?: boolean;
}

export function composerPlaceholder(i: ComposerPlaceholderInput): string {
  if (i.autoRun) {
    if (!i.autoRun.loaded) return "Steer this run…";
    if (i.autoRun.canSteer) return i.autoRun.steerPlaceholder;
    if (i.autoRun.status === "merged") return "Merged. Revert it from the supervisor.";
    if (i.autoRun.status === "running") return `${laneLabel(i.autoRun.slot)} is publishing; Stop it to change course.`;
    return `${laneLabel(i.autoRun.slot)} is done; start a new run from the supervisor.`;
  }
  if (i.busy) return i.touch || i.calm ? "Queue a follow-up…" : "Queue a follow-up (⏎), send it now (⌘⏎), or Esc to stop…";
  if (i.persona) return `Message ${i.agentName}…`;
  if (i.calm) return i.editMode ? "Describe a change…" : "Ask anything…";
  if (i.editMode) return `Describe the change for ${i.workspaceName}…`;
  return `Ask ${i.agentName} anything…`;
}
