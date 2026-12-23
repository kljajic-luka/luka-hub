import type {
  AttachmentDraftItem,
  MessageAttachmentReceipt,
  QueuedFollowUp
} from "@luka-ai-hub/core/attachments";
import type { FileMark } from "@luka-ai-hub/core/fileMarks";
import type { TidyFrameChoice } from "@luka-ai-hub/core/tidyFrame";
import type { HandoffOptions, ThreadMode } from "../types.ts";
import type { AttachmentSendFiles } from "./attachmentSend.ts";
import type { AttachmentStripState, AttachmentTileView, StripTransitionResult } from "./attachmentTileStrip.ts";
import type { TurnProvenance } from "./turnProvenance.ts";

/**
 * Follow-ups that wait for the running turn. One without files lives in this page only, as
 * before. One with files is kept by the hub (ADR 0064): it comes back after a reload, shows
 * on every device and goes out once.
 */
export type QueuedPrompt = {
  id: string;
  text: string;
  /** How the queued draft was made (ADR 0042). */
  provenance?: TurnProvenance;
  agent: string;
  persona?: string;
  threadId: string;
  /** Tidy up's frame for this message (ADR 0061), and how it read when he pressed Send. */
  tidyFrame?: TidyFrameChoice;
  tidyFrameShown?: string;
  /** What he marked in files (ADR 0082). */
  fileMarks?: readonly FileMark[];
  paused?: boolean;
  unconfirmed?: boolean;
  /** Files of the queued prompt (if any). */
  files?: AttachmentSendFiles;
  /** Consent keys for masked pictures approved at queue time. */
  pictureSecretApprovals?: string[];
  /** The mode when he queued it. Only a follow-up with files freezes it. */
  mode?: ThreadMode;
  /** `saving`: shown at once, not confirmed by the hub yet. `stored`: the hub has it. */
  keep?: "saving" | "stored";
  /** When the hub confirmed it here (ms): an answer asked for before that does not know it. */
  storedAt?: number;
  /** It is on its way back into the composer. */
  takingBack?: boolean;
  /** The connection broke while it was sent: it may go again once the page is back. */
  interrupted?: boolean;
  deviceId?: string | null;
} & HandoffOptions;

/** How long another device leaves a follow-up to the one that queued it. */
export const OTHER_DEVICE_GRACE_MS = 4_000;
/** How long a follow-up the hub held back waits before the page asks again. */
export const HELD_RETRY_MS = 5_000;

export function filesToSend(receipts: readonly MessageAttachmentReceipt[]): AttachmentSendFiles | undefined {
  if (receipts.length === 0) return undefined;
  return {
    items: receipts.map(({ attachmentId, clientItemId, selection }) => ({
      attachmentId,
      ...(clientItemId ? { clientItemId } : {}),
      ...(selection ? { selection } : {})
    })),
    receipts: [...receipts]
  };
}

export function fromStoredFollowUp(item: QueuedFollowUp, storedAt: number): QueuedPrompt {
  const { options } = item;
  return {
    id: item.id,
    text: item.text,
    threadId: item.threadId,
    agent: options.agent,
    persona: options.persona,
    mode: options.mode as ThreadMode | undefined,
    provenance: options.provenance as TurnProvenance | undefined,
    tidyFrame: options.tidyFrame as TidyFrameChoice | undefined,
    tidyFrameShown: options.tidyFrameShown,
    ...(options.fileMarks?.length ? { fileMarks: options.fileMarks } : {}),
    handoffIntent: options.handoffIntent as HandoffOptions["handoffIntent"],
    handoffOverrideMarkdown: options.handoffOverrideMarkdown,
    ...(options.pictureSecretApprovals?.length
      ? { pictureSecretApprovals: [...options.pictureSecretApprovals] }
      : {}),
    files: filesToSend(item.files),
    keep: "stored",
    storedAt,
    deviceId: item.deviceId,
    ...(item.paused ? { paused: true } : {})
  };
}

/**
 * The page's queue after the hub said what it holds. The hub decides which follow-ups with
 * files exist and their order; text-only ones keep their places. `gone` names those this page
 * already sent, took back or removed: an older answer must not bring one back. The same list
 * returns the same array, so nothing renders for nothing.
 */
export function mergeStoredFollowUps(
  local: QueuedPrompt[],
  stored: readonly QueuedFollowUp[],
  opts: { gone: ReadonlySet<string>; askedAt: number; now: number }
): QueuedPrompt[] {
  const held = stored.filter((item) => !opts.gone.has(item.id));
  const heldIds = new Set(held.map((item) => item.id));
  const kept = local.filter((item) =>
    !item.keep || heldIds.has(item.id) || item.keep === "saving" || (item.storedAt ?? 0) > opts.askedAt
  );
  const known = new Map(kept.map((item) => [item.id, item]));
  const next = held.map((item): QueuedPrompt => {
    const mine = known.get(item.id);
    if (!mine) return fromStoredFollowUp(item, opts.now);
    const paused = Boolean(mine.paused || item.paused);
    if (mine.keep === "stored" && Boolean(mine.paused) === paused) return mine;
    return { ...mine, keep: "stored", storedAt: mine.storedAt ?? opts.now, deviceId: item.deviceId, ...(paused ? { paused } : {}) };
  });
  // Each thread's stored follow-ups take that thread's places in the hub's order.
  const result = kept.map((item) => {
    if (!heldIds.has(item.id)) return item;
    const index = next.findIndex((candidate) => candidate.threadId === item.threadId);
    return next.splice(index, 1)[0]!;
  });
  result.push(...next);
  return result.length === local.length && result.every((item, index) => item === local[index]) ? local : result;
}

/** Files of a message or of a follow-up as composer tiles. New tile ids: it is a new draft. */
export function tilesFromReceipts(receipts: readonly MessageAttachmentReceipt[], newId: () => string): AttachmentDraftItem[] {
  return receipts.map((file) => ({
    clientItemId: newId(),
    attachmentId: file.attachmentId,
    uploadId: null,
    filename: file.filename,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    acknowledgedBytes: file.sizeBytes,
    state: "ready",
    // Saving into the workspace needs his yes again on every send.
    destination: "agent_only",
    workspaceRelPath: null,
    selection: file.selection ?? null,
    sha256: file.sha256 || null
  }));
}

/** Puts files before the tiles that are there, in their order. One that is already there moves up. */
export function putTilesFirst(state: AttachmentStripState, items: readonly AttachmentDraftItem[]): StripTransitionResult {
  if (items.length === 0) return { state, revokedUrls: [] };
  const front = items.map((item): AttachmentTileView => {
    const here = state.tiles.find((tile) => tile.item.clientItemId === item.clientItemId || (item.attachmentId && tile.item.attachmentId === item.attachmentId));
    return here ?? { item, previewUrl: null, preparingStage: item.state === "ready" ? "ready" : "idle", isPlaceholder: false, hasEntered: false };
  });
  const rest = state.tiles.filter((tile) => !front.includes(tile));
  const label = items.length === 1 ? `${items[0]!.filename} is back in the composer` : `${items.length} files are back in the composer`;
  return { state: { ...state, tiles: [...front, ...rest], announcement: label }, revokedUrls: [] };
}

/** The files of a draft and the pages picked of them, to tell whether anything changed here. */
export function draftFilesSignature(items: readonly Pick<AttachmentDraftItem, "clientItemId" | "selection">[]): string {
  return items.map((item) => `${item.clientItemId}${item.selection ? JSON.stringify(item.selection) : ""}`).join();
}

/** Files another device put into the same draft join the ones here. Nothing is taken out. */
export function addMissingTiles(state: AttachmentStripState, items: readonly AttachmentDraftItem[]): StripTransitionResult {
  const missing = items.filter((item) =>
    !state.tiles.some((tile) => tile.item.clientItemId === item.clientItemId || (item.attachmentId && tile.item.attachmentId === item.attachmentId))
  );
  if (missing.length === 0) return { state, revokedUrls: [] };
  const tiles = missing.map((item): AttachmentTileView => ({
    item, previewUrl: null, preparingStage: item.state === "ready" ? "ready" : "idle", isPlaceholder: false, hasEntered: false
  }));
  return { state: { ...state, tiles: [...state.tiles, ...tiles] }, revokedUrls: [] };
}

/** Both devices' words, none of them twice. */
export function joinDraftTexts(here: string, there: string): string {
  const [a, b] = [here.trim(), there.trim()];
  if (!b || a.includes(b)) return here;
  return !a || b.includes(a) ? there : `${here.trimEnd()}\n${there}`;
}

interface AskedMessage {
  id: string;
  role: string;
  content: string;
  metadata?: { attachments?: MessageAttachmentReceipt[] } | null;
}

/** The message a failed or interrupted reply answered. */
export function requestBefore<T extends AskedMessage>(messages: readonly T[], replyId: string): T | undefined {
  const at = messages.findIndex((message) => message.id === replyId);
  return (at >= 0 ? messages.slice(0, at) : messages).findLast((message) => message.role === "user");
}

/**
 * The send id of a retry: the same failed reply, the same engine and the same place in the
 * thread name the same retry, so two taps or two devices start one turn.
 */
export function retrySendId(messages: readonly AskedMessage[], replyId: string, agent: string): string {
  const at = messages.findIndex((message) => message.id === replyId);
  return `retry-${replyId}-${agent}-${at >= 0 ? messages.length - 1 - at : 0}`.slice(-100);
}

/** True when this exact draft is already a message or a waiting follow-up. */
export function sameMessage(
  draft: { text: string; attachmentIds: readonly string[] },
  other: { text: string; files: readonly { attachmentId: string }[] }
): boolean {
  return draft.text.trim() === other.text.trim() && draft.attachmentIds.join() === other.files.map((file) => file.attachmentId).join();
}

/** Refusals that mean "another device was first". Nothing is wrong, so they are not shown as errors. */
const TAKEN = new Set(["draft_already_sent", "follow_up_gone", "forbidden_thread"]);
export const isTakenElsewhere = (code: string | undefined) => Boolean(code && TAKEN.has(code));

/**
 * A follow-up the hub did not take. Kept back by the page's own hub gate, nothing left: it stays
 * queued and goes once the Mac answers. Otherwise the send may have reached the hub, so it waits
 * as unconfirmed for him to check the thread.
 */
export function queuedAfterNotAccepted(item: QueuedPrompt, result: { status?: number; code?: string } | undefined): QueuedPrompt {
  if (result?.code === "hub_unreachable") return { ...item, paused: false, unconfirmed: false };
  return { ...item, paused: true, unconfirmed: true };
}
