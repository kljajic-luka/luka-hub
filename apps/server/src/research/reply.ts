import type { MessageRecord } from "../db.js";
import { buildResearchRepairPrompt, parseResearchBlock, researchDay, researchReplyContext } from "./block.js";
import type { ResearchService } from "./service.js";

export type ResearchReplyOutcome = "none" | "sent" | "repair" | "gave_up" | "not_sent";

/**
 * What a coding agent's reply with a `hub-research` block does (ADR 0044 decision 3):
 * - a valid block that answers Luka (or answers the hub's repair request) starts a run;
 * - an invalid one gets one repair request to the same agent, then fails visibly;
 * - a block from an autonomous turn is never sent: only Luka's "send it" starts a run.
 */
export async function handleResearchReply(input: {
  service: ResearchService;
  text: string;
  threadId: string;
  workspaceId: string;
  messageId: string;
  agent: string;
  messages: readonly MessageRecord[];
  addNotice: (content: string, metadata: Record<string, unknown>) => void;
  requestRepair: (prompt: string) => Promise<void>;
  now?: Date;
}): Promise<ResearchReplyOutcome> {
  const areas = input.service.areasFor(input.workspaceId);
  const parsed = parseResearchBlock(input.text, { areas, today: researchDay(input.now ?? new Date()) });
  if (!parsed.found) return "none";

  const context = researchReplyContext(input.messages, input.messageId, input.agent);
  if (context === "autonomous") {
    input.addNotice("The `hub-research` block came from an autonomous turn, so it was not sent. Say \"send it\" to send it.", {
      researchNotice: true,
      reason: "not_from_luka",
      speaker: input.agent
    });
    return "not_sent";
  }

  if (parsed.ok) {
    await input.service.submit({
      block: parsed.block,
      threadId: input.threadId,
      workspaceId: input.workspaceId,
      messageId: input.messageId,
      sentBy: input.agent
    });
    return "sent";
  }

  const first = parsed.errors[0] ?? "unreadable";
  if (context === "repair") {
    input.addNotice(`The \`hub-research\` block is still unreadable after one repair (${first}), so nothing was sent.`, {
      researchNotice: true,
      reason: "invalid_research_block",
      speaker: input.agent,
      errors: parsed.errors
    });
    return "gave_up";
  }
  input.addNotice(`The \`hub-research\` block could not be sent (${first}). Asking ${input.agent} to fix it once.`, {
    researchNotice: true,
    researchRepair: true,
    reason: "research_block_repair",
    speaker: input.agent,
    errors: parsed.errors
  });
  await input.requestRepair(buildResearchRepairPrompt(parsed.errors, areas));
  return "repair";
}
