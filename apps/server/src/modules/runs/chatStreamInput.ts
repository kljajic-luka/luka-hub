import type { ChatSendRecord } from "../../db.js";
import { AttachmentStorageError } from "../../attachments/storage.js";
import { HttpError } from "../../infra/http.js";
import type { HandoffIntentMode } from "@luka-ai-hub/core";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";

/** What `POST /api/chat/stream` takes. */
export interface ChatStreamBody {
  agent?: string;
  persona?: string;
  prompt?: string;
  conversationId?: string;
  includeContext?: boolean;
  threadId?: string;
  workspaceId?: string;
  mode?: string;
  handoffIntent?: HandoffIntentMode;
  handoffOverrideMarkdown?: string;
  /** The agent field is final: mentions inside the (quoted) prompt do not reroute. */
  explicitTarget?: boolean;
  /** "Send and continue on" (ADR 0057 decision 3): the thread moves to `agent` with this turn. */
  switchAgent?: boolean;
  /** A card's answers, and a note beside a picked option (ADR 0079 decision 4). The hub writes the turn's words from them. */
  questionReply?: { messageId?: string; answers?: Record<string, string | string[]>; notes?: Record<string, string> };
  /** This turn runs read-only whatever the thread's mode (a Home answer, Calm 10c). Only ever narrows. */
  readOnly?: boolean;
  /** Who wrote this turn (ADR 0042): dictated, typed or pasted. Missing: not captured. */
  provenance?: string;
  clientSendId?: string;
  observedQuestionId?: string | null;
  /**
   * Tidy up's frame (ADR 0061): only the kind and the ambition. The text is built here
   * from the fixed lines, follows his words to the agent and is kept on the message.
   */
  tidyFrame?: unknown;
  /** What he marked in files of this thread (ADR 0082): which file, version and spot. The lines are written here. */
  fileMarks?: unknown;
  projectStart?: unknown;
  /** Files of this turn, by id and in order (ADR 0064). Never their contents. */
  attachments?: unknown;
  /** The draft revision these files and words came from: it is taken once, by one message. */
  draftRevision?: unknown;
  preThreadKey?: unknown;
  /** Approval key matching a heavy-send warning (>10k tokens or >10 images). */
  heavySendApproval?: unknown;
  /** Explicit consent keys (`picsec:v1:...`) for masked pictures in this turn. */
  pictureSecretApprovals?: unknown;
  /**
   * Sends a follow-up the hub holds. Its words, files, engine and mode come from the queue,
   * never from this request. `auto`: the page sends it by itself, so it waits its turn.
   */
  followUp?: { id?: unknown; auto?: unknown };
}

/**
 * A follow-up the hub holds becomes this send (ADR 0064): its words, files, engine and mode come
 * from the queue, never from the request. Already sent: the earlier send answers instead.
 */
export function takeQueuedFollowUp(
  body: ChatStreamBody,
  { db, followUpGone, followUpHold, followUps }: Pick<TurnRouteDeps, "db" | "followUpGone" | "followUpHold" | "followUps">
): { queueItemId?: string; earlier?: ChatSendRecord } {
  if (body.followUp === undefined) return {};
  if (!followUps) throw new HttpError(404, "Attachments feature is disabled");
  const { id, auto } = body.followUp ?? {};
  const home = body.threadId ? db.getThread(body.threadId) : null;
  if (!home || typeof id !== "string") throw new HttpError(400, "A follow-up needs its id and its thread");
  const sent = db.getChatSendIdempotency(home.id, id);
  if (sent) return { earlier: sent };
  const queued = followUps.getWithSelections(id, home.id);
  if (!queued) throw followUpGone();
  const { item, sendItems } = queued;
  const hold = auto === true ? followUpHold(item) : null;
  if (hold) throw new AttachmentStorageError(409, "follow_up_waits", "This follow-up waits for you", { reason: hold });
  const { options } = item;
  Object.assign(body, {
    prompt: item.text, attachments: sendItems,
    agent: options.agent, persona: options.persona, mode: options.mode, provenance: options.provenance,
    tidyFrame: options.tidyFrame, fileMarks: options.fileMarks, handoffIntent: options.handoffIntent, handoffOverrideMarkdown: options.handoffOverrideMarkdown,
    heavySendApproval: options.heavySendApproval,
    pictureSecretApprovals: options.pictureSecretApprovals,
    clientSendId: item.id, observedQuestionId: null, workspaceId: home.workspaceId,
    draftRevision: undefined, preThreadKey: undefined, questionReply: undefined, switchAgent: undefined, explicitTarget: undefined
  });
  return { queueItemId: item.id };
}
