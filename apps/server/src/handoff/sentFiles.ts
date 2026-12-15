import {
  isValidAttachmentId, parsePageRange, receiptDeliveryLabel, SENT_FILE_REQUEST_MAX, withSelectedPages,
  type MessageAttachmentReceipt, type MessageFileRequest
} from "@luka-ai-hub/core/attachments";
import type { MessageRecord } from "../db.js";
import type { SentFileEntry } from "./types.js";

/**
 * Files sent earlier in a thread follow it to the next engine as a list, never as contents
 * (ADR 0064 decision 15). The engine asks for one with a `hub-files` block; Luka adds it to his
 * next message, and Send checks it again like any file.
 */

/** Storage states of thread files by id, as `HandoffStore.sentFileStates` reads them. */
export type SentFileStates = (ids: string[]) => Map<string, string>;

function receiptsOf(message: MessageRecord): MessageAttachmentReceipt[] {
  const meta = message.metadata;
  if (message.role !== "user" || !meta || meta.pending || meta.attachmentsPending || !Array.isArray(meta.attachments)) return [];
  return (meta.attachments as unknown[]).filter((value): value is MessageAttachmentReceipt => {
    const receipt = value as Partial<MessageAttachmentReceipt> | null;
    return Boolean(receipt && typeof receipt.attachmentId === "string" && isValidAttachmentId(receipt.attachmentId) &&
      typeof receipt.filename === "string");
  });
}

/** The engine whose reply answered the message at `index`: the first own reply before the next message of his. */
function answeredBy(messages: readonly MessageRecord[], index: number): string | null {
  for (let i = index + 1; i < messages.length; i += 1) {
    const message = messages[i]!;
    if (message.role === "user") return null;
    if (message.role === "assistant" && !message.metadata?.pending && !message.metadata?.personaEngine) return message.agent;
  }
  return null;
}

function unavailableReason(state: string | undefined): SentFileEntry["unavailable"] {
  if (state === "ready" || state === "redacted") return undefined;
  if (state === "quarantined") return "held";
  if (state === "blocked") return "blocked";
  return "deleted";
}

/** The latest receipt of each sent file, oldest first: a file sent again moves to its newest place. */
function latestReceipts(messages: readonly MessageRecord[]) {
  const latest = new Map<string, { receipt: MessageAttachmentReceipt; message: MessageRecord; index: number }>();
  messages.forEach((message, index) => {
    for (const receipt of receiptsOf(message)) {
      latest.delete(receipt.attachmentId);
      latest.set(receipt.attachmentId, { receipt, message, index });
    }
  });
  return latest;
}

export function collectSentFiles(messages: readonly MessageRecord[], states?: SentFileStates): SentFileEntry[] {
  const latest = latestReceipts(messages);
  const known = states?.([...latest.keys()]);
  return [...latest.values()].map(({ receipt, message, index }) => {
    const unavailable = known ? unavailableReason(known.get(receipt.attachmentId)) : undefined;
    return {
      attachmentId: receipt.attachmentId,
      filename: receipt.filename,
      kind: typeof receipt.kind === "string" ? receipt.kind : "binary",
      sizeBytes: Number.isFinite(receipt.sizeBytes) ? receipt.sizeBytes : 0,
      ...(receipt.document?.pageCount !== undefined ? { pageCount: receipt.document.pageCount } : {}),
      engine: answeredBy(messages, index),
      delivery: receipt.workspaceCopy?.status === "saved" && !unavailable
        ? `${receiptDeliveryLabel(receipt)} · Saved to ${JSON.stringify(receipt.workspaceCopy.relPath)}`
        : receiptDeliveryLabel(receipt),
      messageId: message.id,
      ...(unavailable ? { unavailable } : {})
    };
  });
}

const REQUEST_BLOCK = /```hub-files[ \t]*\n([\s\S]*?)\n[ \t]*```[ \t]*/gi;

/**
 * Takes every `hub-files` block out of a reply and keeps the earlier files of this thread it
 * names that may still be sent, with the pages asked for. A block names files by id only; a
 * name, a path or a file of another thread is refused.
 */
export function extractFileRequest(text: string, messages: readonly MessageRecord[], states: SentFileStates): {
  cleanedText: string; request?: MessageFileRequest;
} {
  const asked: { id: string; pages?: string }[] = [];
  let found = false;
  const cleanedText = text.replace(REQUEST_BLOCK, (_block, body: string) => {
    found = true;
    try {
      const parsed = JSON.parse(body) as { read?: unknown };
      for (const item of Array.isArray(parsed.read) ? parsed.read : []) {
        const entry = typeof item === "string" ? { id: item } : item as { id?: unknown; pages?: unknown };
        if (typeof entry?.id === "string") asked.push({ id: entry.id, ...(typeof entry.pages === "string" ? { pages: entry.pages } : {}) });
      }
    } catch {
      // A block that is not JSON asks for nothing; its text is still taken out.
    }
    return "";
  }).trimEnd();
  if (!found) return { cleanedText: text };
  const latest = latestReceipts(messages);
  const unique = [...new Map(asked.map((entry) => [entry.id, entry])).values()];
  const known = states(unique.map((entry) => entry.id).filter((id) => latest.has(id)));
  const files: MessageAttachmentReceipt[] = [];
  for (const entry of unique) {
    const sent = latest.get(entry.id)?.receipt;
    if (!sent || unavailableReason(known.get(entry.id)) || files.length >= SENT_FILE_REQUEST_MAX) continue;
    const pages = entry.pages && sent.document?.pageCount ? parsePageRange(entry.pages) : null;
    const inRange = pages?.filter((page) => page <= (sent.document?.pageCount ?? 0));
    files.push(inRange?.length ? { ...sent, selection: withSelectedPages(sent.selection ?? null, inRange) } : sent);
  }
  const refused = unique.length - files.length;
  return {
    cleanedText,
    ...(files.length || refused ? { request: { files, ...(refused ? { refused } : {}) } } : {})
  };
}
