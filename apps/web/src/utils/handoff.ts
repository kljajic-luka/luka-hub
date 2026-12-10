import type { ThreadMessage, ThreadMode } from "../types.ts";
import { PERSONA_AGENT } from "./personas.ts";

export interface HandoffTurn {
  promptText: string;
  agent: string;
  persona?: string;
  threadId: string;
  workspaceId: string;
  mode: ThreadMode;
  explicitTarget: true;
}

/**
 * Hands a reply to another agent as one streamed turn, so the answer lands in the
 * thread. Do not also call `POST /api/handoff`: that endpoint runs the target
 * itself, so the agent would run (and in Edit mode, edit files) twice.
 */
export async function handOffReply(opts: {
  message: Pick<ThreadMessage, "content" | "agent" | "metadata">;
  thread: { id: string; workspaceId: string; mode: ThreadMode };
  targetAgent: string;
  targetPersona?: string;
  runTurn: (turn: HandoffTurn) => Promise<{ error?: string }>;
  onHandedOff: (label: string) => void;
}): Promise<void> {
  const { message, thread, targetAgent, targetPersona } = opts;
  const source = message.metadata?.personaHandle ?? message.agent ?? "agent";
  const { error } = await opts.runTurn({
    promptText: `Handed off from ${source}:\n\n${message.content}`,
    agent: targetAgent,
    persona: targetPersona,
    threadId: thread.id,
    workspaceId: thread.workspaceId,
    mode: thread.mode,
    // The quoted answer may mention other agents; only the picked target runs.
    explicitTarget: true
  });
  // A role card shows its own presence in the thread, so it needs no toast.
  if (!error && targetAgent !== PERSONA_AGENT) {
    opts.onHandedOff(targetPersona ? `@${targetPersona}` : targetAgent);
  }
}
