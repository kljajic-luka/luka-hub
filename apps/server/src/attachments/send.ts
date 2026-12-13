import {
  ATTACHMENT_INLINE_TEXT_MAX_BYTES,
  ATTACHMENT_INLINE_TOTAL_MAX_BYTES,
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  ATTACHMENT_MAX_MESSAGE_BYTES,
  buildUserPromptWithAttachments,
  estimateAttachmentTokens,
  evaluateHeavySend,
  formatPreparedAttachmentAppendix,
  formatPreparedAttachmentBlock,
  isValidAttachmentId,
  isVideoMimeOrFilename,
  metadataOnlyReasonForBlock,
  normalizeAttachmentSelection,
  type AttachmentBlobSummary,
  type AttachmentFileKind,
  type AttachmentHeavySendCheck,
  type AttachmentPreviewBlock,
  type AttachmentSendItemInput,
  type AttachmentSendPreview,
  type MessageAttachmentReceipt,
  type PreparedAttachmentBlock,
  type PreparedAttachmentEnvelope
} from "@luka-ai-hub/core";
import { AttachmentStorageError, type AttachmentStorage } from "./storage.js";

/**
 * Checks and prepares the files of one send (ADR 0064). The request names files by id; the
 * hub reads them from its private storage and builds the text the agent gets. Nothing here
 * writes to a workspace.
 */

const RAW_CONTENT_KEYS = ["bytes", "data", "base64", "content", "dataUrl", "buffer", "file"] as const;
const CLIENT_ITEM_ID_MAX = 128;

function badInput(code: string, message: string): AttachmentStorageError {
  return new AttachmentStorageError(400, code, message);
}

/** `undefined` and `null` mean "no files". An array must name 1 to 20 different files, by id only. */
export function validateAttachmentSendInputs(raw: unknown): AttachmentSendItemInput[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw badInput("invalid_attachments", "attachments must be a list");
  if (raw.length === 0) throw badInput("empty_attachments", "attachments must not be an empty list");
  if (raw.length > ATTACHMENT_MAX_FILES_PER_MESSAGE) {
    throw badInput("too_many_attachments", `A message can carry at most ${ATTACHMENT_MAX_FILES_PER_MESSAGE} files`);
  }
  const seen = new Set<string>();
  return raw.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw badInput("invalid_attachments", "Each attachment must be an object with an attachmentId");
    }
    const item = entry as Record<string, unknown>;
    if (RAW_CONTENT_KEYS.some((key) => Object.hasOwn(item, key))) {
      throw badInput("raw_content_not_allowed", "Send files by attachmentId. File contents do not belong in a chat request");
    }
    const { attachmentId, clientItemId } = item;
    if (typeof attachmentId !== "string" || !isValidAttachmentId(attachmentId)) {
      throw badInput("invalid_attachment_id", "Invalid attachment id");
    }
    if (seen.has(attachmentId)) throw badInput("duplicate_attachment", "The same file is attached twice");
    seen.add(attachmentId);
    if (
      clientItemId !== undefined &&
      clientItemId !== null &&
      (typeof clientItemId !== "string" || clientItemId.length > CLIENT_ITEM_ID_MAX)
    ) {
      throw badInput("invalid_client_item_id", "Invalid clientItemId");
    }
    let selection: AttachmentSendItemInput["selection"] = undefined;
    if (item.selection !== undefined && item.selection !== null) {
      try {
        selection = normalizeAttachmentSelection(item.selection, true);
      } catch (err) {
        throw badInput("invalid_selection", err instanceof Error ? err.message : "Invalid selection");
      }
    }
    return {
      attachmentId,
      ...(typeof clientItemId === "string" ? { clientItemId } : {}),
      ...(selection ? { selection } : {})
    };
  });
}

/** Used only when the safety scan left no report. Anything unclear stays `binary`, so it is never read as text. */
function kindFromMetadata(blob: AttachmentBlobSummary): AttachmentFileKind {
  const mime = (blob.detectedMime ?? blob.declaredMime).toLowerCase();
  const name = blob.filename.toLowerCase();
  if (isVideoMimeOrFilename(mime, name)) return "video";
  if (mime.startsWith("image/") && mime !== "image/svg+xml") return "image";
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (/\.(docx|xlsx|pptx)$/.test(name)) return "ooxml";
  if (/\.(zip|tar|gz|tgz|bz2|xz|7z|rar)$/.test(name)) return "archive";
  if (mime.startsWith("text/") || /^application\/(json|xml|yaml|toml)$/.test(mime)) return "text";
  return "binary";
}

/** Decodes the start of a file as UTF-8 without splitting a character. Null: it is not text. */
export function decodeTextHead(head: Buffer, maxBytes: number): { text: string; bytes: number } | null {
  let end = Math.min(head.length, maxBytes);
  if (end < head.length) {
    // Step back over a character the cut would split.
    while (end > 0 && (head[end]! & 0xc0) === 0x80) end -= 1;
  }
  const slice = head.subarray(0, end);
  if (slice.includes(0)) return null;
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(slice), bytes: end };
  } catch {
    return null;
  }
}

export interface PreparedSentAttachments {
  receipts: MessageAttachmentReceipt[];
  envelope: PreparedAttachmentEnvelope;
  /** Files uploaded before the thread existed. The send binds them to it. */
  unassignedBlobIds: string[];
}

export async function prepareSentAttachments(opts: {
  storage: AttachmentStorage;
  items: readonly AttachmentSendItemInput[];
  workspaceId: string;
  threadId: string | null;
  /** True when a message in another thread already carries the file. */
  sentInOtherThread: (attachmentId: string, threadId: string) => boolean;
  maxMessageBytes?: number;
}): Promise<PreparedSentAttachments> {
  const { storage, items, workspaceId, threadId } = opts;
  const scope = { workspaceId };
  const unassignedBlobIds: string[] = [];

  // Every file is checked before any is read.
  const blobs = items.map((item) => {
    const blob = storage.getDeliverableBlob(item.attachmentId, scope);
    if (blob.threadId !== threadId) {
      if (blob.threadId !== null || opts.sentInOtherThread(blob.id, threadId ?? "")) {
        throw new AttachmentStorageError(403, "forbidden_thread", "Attachment belongs to another thread");
      }
      if (threadId !== null) unassignedBlobIds.push(blob.id);
    }
    return blob;
  });
  const totalBytes = blobs.reduce((sum, blob) => sum + blob.sizeBytes, 0);
  const maxMessageBytes = opts.maxMessageBytes ?? ATTACHMENT_MAX_MESSAGE_BYTES;
  if (totalBytes > maxMessageBytes) {
    throw new AttachmentStorageError(413, "message_too_large", "The files in this message are too large together", {
      totalBytes,
      maxBytes: maxMessageBytes
    });
  }

  const blocks: PreparedAttachmentBlock[] = [];
  let inlineBytes = 0;
  for (const [index, blob] of blobs.entries()) {
    const kind = storage.getSafetyReport(blob.id, scope)?.detectedKind ?? kindFromMetadata(blob);
    const base = {
      position: index + 1,
      attachmentId: blob.id,
      filename: blob.filename,
      mimeType: blob.detectedMime ?? blob.declaredMime,
      kind,
      sizeBytes: blob.sizeBytes
    };
    const metadataOnly = (note?: string) =>
      blocks.push({ ...base, deliveryMode: "metadata_only", ...(note ? { note } : {}) });

    if (kind !== "text" && kind !== "code") {
      metadataOnly();
      continue;
    }
    const room = Math.min(ATTACHMENT_INLINE_TEXT_MAX_BYTES, ATTACHMENT_INLINE_TOTAL_MAX_BYTES - inlineBytes);
    if (room <= 0) {
      metadataOnly("The text limit of this message was already used by the files before it.");
      continue;
    }
    // A few extra bytes show where the last character ends.
    const head = await storage.readDeliverableBlobHead(blob.id, room + 4, scope);
    const decoded = decodeTextHead(head, room);
    if (!decoded) {
      metadataOnly("It is not readable UTF-8 text.");
      continue;
    }
    inlineBytes += decoded.bytes;
    blocks.push({
      ...base,
      deliveryMode: "inline_text",
      text: decoded.text,
      includedBytes: decoded.bytes,
      ...(decoded.bytes < blob.sizeBytes ? { truncated: true } : {})
    });
  }

  const receipts = blocks.map((block, index): MessageAttachmentReceipt => ({
    attachmentId: block.attachmentId,
    ...(items[index]!.clientItemId ? { clientItemId: items[index]!.clientItemId } : {}),
    position: block.position,
    filename: block.filename,
    mimeType: block.mimeType,
    sizeBytes: block.sizeBytes,
    sha256: blobs[index]!.sha256,
    kind: block.kind,
    deliveryMode: block.deliveryMode,
    ...(block.truncated ? { truncated: true } : {})
  }));
  return { receipts, envelope: { blocks, totalBytes, inlineBytes }, unassignedBlobIds };
}

export const GROK_FILES_UNSUPPORTED_REASON =
  "Grok cannot receive files. Pick Claude, Codex or Antigravity, or remove the files.";

/**
 * Builds the read-only "What the agent sees" preview from the exact same preparation
 * and prompt-building functions used during Send.
 */
export async function buildAttachmentSendPreview(opts: {
  storage: AttachmentStorage;
  items: readonly AttachmentSendItemInput[];
  workspaceId: string;
  threadId: string | null;
  sentInOtherThread: (attachmentId: string, threadId: string) => boolean;
  engine: string;
  supported: boolean;
  userText?: string;
}): Promise<AttachmentSendPreview> {
  const { items, engine, supported, userText = "" } = opts;
  if (items.length === 0) {
    const emptyEnvelope: PreparedAttachmentEnvelope = { blocks: [], totalBytes: 0, inlineBytes: 0 };
    return {
      engine,
      supported,
      ...(supported ? {} : { unsupportedReason: GROK_FILES_UNSUPPORTED_REASON }),
      blocks: [],
      appendix: "",
      prompt: userText,
      totalBytes: 0,
      inlineBytes: 0,
      inlineLimitBytes: ATTACHMENT_INLINE_TOTAL_MAX_BYTES,
      perFileInlineLimitBytes: ATTACHMENT_INLINE_TEXT_MAX_BYTES,
      estimatedAddedTokens: 0,
      estimateUncertain: false,
      imageCount: 0,
      heavy: evaluateHeavySend({ engine, items, envelope: emptyEnvelope, supported })
    };
  }

  const prepared = await prepareSentAttachments({
    storage: opts.storage,
    items,
    workspaceId: opts.workspaceId,
    threadId: opts.threadId,
    sentInOtherThread: opts.sentInOtherThread
  });
  const { envelope } = prepared;
  const heavy = evaluateHeavySend({ engine, items, envelope, supported });

  if (!supported) {
    const blocks: AttachmentPreviewBlock[] = envelope.blocks.map((block, index) => ({
      ...block,
      deliveryMode: "metadata_only",
      text: undefined,
      truncated: undefined,
      includedBytes: undefined,
      formattedBlock: "",
      estimatedTokens: 0,
      metadataOnlyReason: GROK_FILES_UNSUPPORTED_REASON,
      selection: items[index]?.selection ?? null
    }));
    return {
      engine,
      supported: false,
      unsupportedReason: GROK_FILES_UNSUPPORTED_REASON,
      blocks,
      appendix: "",
      prompt: userText,
      totalBytes: envelope.totalBytes,
      inlineBytes: 0,
      inlineLimitBytes: ATTACHMENT_INLINE_TOTAL_MAX_BYTES,
      perFileInlineLimitBytes: ATTACHMENT_INLINE_TEXT_MAX_BYTES,
      estimatedAddedTokens: 0,
      estimateUncertain: false,
      imageCount: heavy.imageCount,
      heavy
    };
  }

  const appendix = formatPreparedAttachmentAppendix(envelope);
  const prompt = buildUserPromptWithAttachments(userText, envelope);
  const blocks: AttachmentPreviewBlock[] = envelope.blocks.map((block, index) => {
    const formattedBlock = formatPreparedAttachmentBlock(block);
    const reason = metadataOnlyReasonForBlock(block);
    return {
      ...block,
      formattedBlock,
      estimatedTokens: estimateAttachmentTokens(formattedBlock),
      ...(reason ? { metadataOnlyReason: reason } : {}),
      selection: items[index]?.selection ?? null
    };
  });

  return {
    engine,
    supported: true,
    blocks,
    appendix,
    prompt,
    totalBytes: envelope.totalBytes,
    inlineBytes: envelope.inlineBytes,
    inlineLimitBytes: ATTACHMENT_INLINE_TOTAL_MAX_BYTES,
    perFileInlineLimitBytes: ATTACHMENT_INLINE_TEXT_MAX_BYTES,
    estimatedAddedTokens: heavy.estimatedAddedTokens,
    estimateUncertain: true,
    imageCount: heavy.imageCount,
    heavy
  };
}

/**
 * Server-side enforcement for heavy sends (>10k added tokens or >10 images).
 * Throws 409 `heavy_send_confirmation_required` unless the request carries the exact
 * approval key for this engine, ordered files, and selections.
 */
export function assertHeavySendApproved(opts: {
  engine: string;
  items: readonly AttachmentSendItemInput[];
  envelope: PreparedAttachmentEnvelope;
  approvalKey?: string | null;
}): AttachmentHeavySendCheck {
  const heavy = evaluateHeavySend({
    engine: opts.engine,
    items: opts.items,
    envelope: opts.envelope,
    supported: true
  });
  if (heavy.required && opts.approvalKey !== heavy.approvalKey) {
    const parts: string[] = [];
    if (heavy.reasons.includes("tokens")) {
      parts.push(`about ${heavy.estimatedAddedTokens.toLocaleString("en-US")} added tokens (est.)`);
    }
    if (heavy.reasons.includes("images")) {
      parts.push(`${heavy.imageCount} images`);
    }
    throw new AttachmentStorageError(
      409,
      "heavy_send_confirmation_required",
      `This send adds ${parts.join(" and ")}. Confirm before sending.`,
      { heavy, engine: opts.engine }
    );
  }
  return heavy;
}
