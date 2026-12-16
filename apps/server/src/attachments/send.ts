import { readWorkspaceCopy } from "./workspaceCopy.js";
import {
  ATTACHMENT_INLINE_TEXT_MAX_BYTES,
  ATTACHMENT_INLINE_TOTAL_MAX_BYTES,
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  ATTACHMENT_MAX_MESSAGE_BYTES,
  base64EncodedBytes,
  buildUserPromptWithAttachments,
  computePictureSecretApprovalKey,
  engineCopySize,
  estimateAttachmentTokens,
  evaluateHeavySend,
  formatPreparedAttachmentAppendix,
  formatPageRange,
  formatPreparedAttachmentBlock,
  getEngineImageProfile,
  isValidAttachmentId,
  isVideoMimeOrFilename,
  metadataOnlyReasonForBlock,
  normalizeAttachmentSelection,
  selectedImageMode,
  selectedImageSize,
  selectedPages,
  type AttachmentBlobSummary,
  type AttachmentFileKind,
  type AttachmentHeavySendCheck,
  type AttachmentImageFacts,
  type AttachmentImageReceiptFacts,
  type AttachmentPreviewBlock,
  type AttachmentSendItemInput,
  type AttachmentSendPreview,
  type AttachmentTransportMethod,
  type ClaudeVisionTier,
  type MessageAttachmentReceipt,
  type PreparedAttachmentBlock,
  type PreparedAttachmentEnvelope,
  type PreparedAttachmentImage,
  type PreparedDocumentPart
} from "@luka-ai-hub/core";
import { imageFailureReason, unsureRange, type PictureReader, type PictureText } from "./images.js";
import { documentFailureReason, documentPlan, type DocumentReader, type DocumentText } from "./documents.js";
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
    const workspaceCopy = readWorkspaceCopy(item.workspaceCopy);
    return {
      attachmentId,
      ...(workspaceCopy ? { workspaceCopy } : {}),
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

const LIMIT_USED_NOTE = "The text limit of this message was already used by the files before it.";

/** "a", "a and b", "a, b and c". */
const listWords = (words: readonly string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** What a block gets from its document: the text page by page, or the reason there is none. */
type DocumentBlock = Pick<PreparedAttachmentBlock, "deliveryMode" | "document" | "parts" | "includedBytes" | "truncated" | "note">;

/**
 * Lays out the picked pages of a document within `room` bytes of text. Every page that is not
 * there gets a mark that says why, so the agent never takes a part for the whole.
 */
export function layOutDocument(doc: DocumentText, picked: readonly number[] | null, room: number): DocumentBlock {
  const { pageCount, pages, format } = doc;
  const known = pageCount === null ? {} : { document: { pageCount } };
  const nameOnly = (note: string): DocumentBlock => ({ deliveryMode: "metadata_only", note, ...known });

  const wanted = picked && pageCount !== null ? picked.filter((page) => page <= pageCount) : null;
  if (wanted?.length === 0) {
    return nameOnly(`None of the picked pages exist. It has ${pageCount} page${pageCount === 1 ? "" : "s"}.`);
  }
  if (doc.failure) return nameOnly(documentFailureReason(doc.failure, format));
  const read = new Map(pages.map((entry) => [entry.page, entry.text]));
  const chosen = wanted ?? (pageCount === null ? [1] : Array.from({ length: pageCount }, (_, i) => i + 1));
  if (!chosen.some((page) => read.get(page))) {
    const which = wanted && wanted.length < pageCount! ? `Page${wanted.length === 1 ? "" : "s"} ${formatPageRange(wanted)} ${wanted.length === 1 ? "has" : "have"}` : "It has";
    return {
      ...nameOnly(`${which} no readable text: probably a scan or pictures only.`),
      ...(pageCount !== null ? { document: { pageCount, emptyPages: formatPageRange(chosen.filter((page) => read.has(page))) } } : {})
    };
  }
  if (room <= 0) return nameOnly(LIMIT_USED_NOTE);

  const parts: PreparedDocumentPart[] = [];
  const sent: number[] = [];
  const empty: number[] = [];
  const left: number[] = [];
  let bytes = 0;
  let masked = 0;
  let full = false;
  // Pages next to each other that are missing for the same reason share one mark.
  let gap: { why: "not_picked" | "no_text" | "limit"; pages: number[] } | null = null;
  const closeGap = () => {
    if (gap) parts.push({ type: "gap", pages: formatPageRange(gap.pages), why: gap.why });
    gap = null;
  };
  const skip = (page: number, why: "not_picked" | "no_text" | "limit") => {
    left.push(page);
    if (gap?.why !== why) closeGap();
    gap ??= { why, pages: [] };
    gap.pages.push(page);
  };
  const want = new Set(chosen);
  for (let page = 1; page <= (pageCount ?? 1); page += 1) {
    if (!want.has(page)) {
      skip(page, "not_picked");
      continue;
    }
    const text = read.get(page);
    // Reading stops at its own limits, and such a page is as left out as one over the text limit.
    if (full || text === undefined) {
      skip(page, "limit");
      continue;
    }
    if (!text) {
      empty.push(page);
      skip(page, "no_text");
      continue;
    }
    const encoded = Buffer.from(text);
    const head = encoded.length > room - bytes ? decodeTextHead(encoded, room - bytes) : null;
    full = head !== null;
    if (head && !head.text.trim()) {
      skip(page, "limit");
      continue;
    }
    closeGap();
    parts.push({ type: "text", page: pageCount === null ? null : page, text: head ? head.text : text, ...(head ? { cut: true } : {}) });
    bytes += head ? head.bytes : encoded.length;
    masked += doc.masked?.[page] ?? 0;
    sent.push(page);
  }
  closeGap();
  if (sent.length === 0) return nameOnly(LIMIT_USED_NOTE);

  const notes: string[] = [];
  const beyond = picked && pageCount !== null ? picked.filter((page) => page > pageCount) : [];
  if (beyond.length > 0) notes.push(`Picked page${beyond.length === 1 ? "" : "s"} ${formatPageRange(beyond)} ${beyond.length === 1 ? "does" : "do"} not exist.`);
  if (picked && pageCount === null) notes.push("This document has no fixed pages, so the page choice did not apply.");
  if (masked > 0) notes.push(maskedNote(masked));
  if (doc.leftOut) notes.push(`Not included: ${listWords(doc.leftOut)}.`);
  const cut = parts.some((part) => part.type === "text" ? part.cut : part.why === "limit");
  return {
    deliveryMode: "inline_text",
    parts,
    includedBytes: bytes,
    ...(cut ? { truncated: true } : {}),
    document: {
      pageCount,
      ...(pageCount !== null ? { sentPages: formatPageRange(sent) } : {}),
      ...(left.length > 0 ? { omittedPages: formatPageRange(left) } : {}),
      ...(empty.length > 0 ? { emptyPages: formatPageRange(empty) } : {})
    },
    ...(notes.length > 0 ? { note: notes.join(" ") } : {})
  };
}

const maskedNote = (count: number) =>
  `${count === 1 ? "1 string that looks" : `${count} strings that look`} like a secret ${count === 1 ? "was" : "were"} replaced with a [REDACTED] mark.`;

/** What a block gets from its picture: the text in it, or the reason there is none. */
type PictureBlock = Pick<PreparedAttachmentBlock, "deliveryMode" | "image" | "text" | "includedBytes" | "truncated" | "note">;

function pictureEngineDisplayName(engine?: string): string {
  if (engine === "claude") return "Claude";
  if (engine === "codex") return "Codex";
  if (engine === "antigravity") return "Antigravity";
  return "This agent";
}

/** Null: the hub is still reading the text. The picture itself is not sent in any case. */
export function layOutPicture(found: PictureText | null, room: number, engine?: string): PictureBlock {
  if (!found) {
    return { deliveryMode: "metadata_only", image: { reading: true }, note: "The hub was still reading the text in this picture." };
  }
  if (found.failure) return { deliveryMode: "metadata_only", note: imageFailureReason(found.failure) };
  const facts = { width: found.width, height: found.height, ...(found.animated ? { animated: true } : {}) };
  const nameOnly = (note: string): PictureBlock => ({ deliveryMode: "metadata_only", image: facts, note });
  if (!found.text) {
    return nameOnly(
      `No readable text was found in this picture, and ${pictureEngineDisplayName(engine)} cannot get pictures from the hub.`
    );
  }
  if (room <= 0) return nameOnly(LIMIT_USED_NOTE);
  const encoded = Buffer.from(found.text);
  const head = encoded.length > room ? decodeTextHead(encoded, room) : null;
  const text = head ? head.text : found.text;
  if (!text.trim()) return nameOnly(LIMIT_USED_NOTE);
  const unsureLines = unsureRange(found, text.split("\n").length);
  const notes = [
    ...(found.animated ? ["This picture moves. Only its first frame was read."] : []),
    ...(found.masked > 0 ? [maskedNote(found.masked)] : [])
  ];
  return {
    deliveryMode: "inline_text",
    text,
    includedBytes: head ? head.bytes : encoded.length,
    image: { ...facts, ...(unsureLines ? { unsureLines } : {}), ...(found.masked > 0 ? { masked: found.masked } : {}) },
    ...(head ? { truncated: true } : {}),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {})
  };
}

/** How long a send waits for text that is still being read. He sees the spinner of Send meanwhile. */
export const PICTURE_WAIT_SEND_MS = 4_000;
/** A preview answers sooner: it shows that the text is being read, and asks again. */
export const PICTURE_WAIT_PREVIEW_MS = 600;

export const HUB_NATIVE_IMAGE_ENGINES = new Set<string>(["claude", "codex", "antigravity"]);

export function hubSupportsNativeImages(engine: string): boolean {
  return HUB_NATIVE_IMAGE_ENGINES.has(engine);
}

export interface PictureDeliveryPolicy {
  engine: string;
  /** True for engines whose native picture transport is enabled in this hub (Claude, Codex, Antigravity). */
  hubSupportsNative: boolean;
  /** Fresh `live_probe` verified native vision for current (engine, cliVersion, model, executionMode). */
  canSendNativeImage: boolean;
  transport?: AttachmentTransportMethod;
  /** Plain-language reason when `hubSupportsNative` is true but capability is unverified/stale. */
  unverifiedReason?: string;
  model?: string;
  visionTier?: ClaudeVisionTier;
  /** Explicit consent keys (`picsec:v1:...`) granted by Luka for masked pictures in this turn. */
  secretApprovals?: ReadonlySet<string>;
  /** True during read-only composer preview so reading states explain upcoming checks. */
  isPreview?: boolean;
}

export interface PreparedSentAttachments {
  workspaceInputs?: readonly AttachmentSendItemInput[];
  receipts: MessageAttachmentReceipt[];
  envelope: PreparedAttachmentEnvelope;
  /** Upright, metadata-stripped picture copies in tile order (never stored or logged). */
  images: PreparedAttachmentImage[];
  /** Files uploaded before the thread existed. The send binds them to it. */
  unassignedBlobIds: string[];
}

export async function prepareSentAttachments(opts: {
  storage: AttachmentStorage;
  documents: DocumentReader;
  pictures: PictureReader;
  /** How long to wait for text that is still being read in a picture. */
  pictureWaitMs?: number;
  picturePolicy?: PictureDeliveryPolicy;
  items: readonly AttachmentSendItemInput[];
  workspaceId: string;
  threadId: string | null;
  /** True when a message in another thread already carries the file. */
  sentInOtherThread: (attachmentId: string, threadId: string) => boolean;
  maxMessageBytes?: number;
}): Promise<PreparedSentAttachments> {
  const { storage, items, workspaceId, threadId, picturePolicy } = opts;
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

  // Documents are read side by side: the wait for a batch is the wait for its slowest file.
  const kinds = blobs.map((blob) => storage.getSafetyReport(blob.id, scope)?.detectedKind ?? kindFromMetadata(blob));
  const plans = blobs.map((blob, index) => documentPlan(kinds[index]!, blob));
  const waitMs = opts.pictureWaitMs ?? PICTURE_WAIT_SEND_MS;
  const [documents, pictures] = await Promise.all([
    Promise.all(
      plans.map((plan, index) =>
        plan && "format" in plan ? opts.documents.read(blobs[index]!, plan.format, selectedPages(items[index]!.selection), scope) : null
      )
    ),
    Promise.all(blobs.map((blob, index) => (kinds[index] === "image" ? opts.pictures.text(blob, waitMs, scope) : null)))
  ]);

  for (const [index, item] of items.entries()) {
    if (!item.workspaceCopy || item.workspaceCopy.collision === "skip") continue;
    const picture = pictures[index];
    if (kinds[index] === "image" && (!picture || picture.failure || picture.masked > 0 || picture.animated)) {
      throw new AttachmentStorageError(409, "workspace_copy_held", "This picture cannot be saved because its safety review is incomplete or found a secret.");
    }
    const plan = plans[index];
    if (plan && "format" in plan) {
      const document = selectedPages(item.selection)
        ? await opts.documents.read(blobs[index]!, plan.format, null, scope)
        : documents[index];
      if (document?.masked && Object.keys(document.masked).length) {
        throw new AttachmentStorageError(409, "workspace_copy_held", "The document contains masked text. Save a safe copy instead.");
      }
    }
  }

  const blocks: PreparedAttachmentBlock[] = [];
  const images: PreparedAttachmentImage[] = [];
  let inlineBytes = 0;
  let nativeBase64Bytes = 0;

  for (const [index, blob] of blobs.entries()) {
    const kind = kinds[index]!;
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

    const room = Math.min(ATTACHMENT_INLINE_TEXT_MAX_BYTES, ATTACHMENT_INLINE_TOTAL_MAX_BYTES - inlineBytes);
    const doc = documents[index];
    if (doc) {
      const laidOut = layOutDocument(doc, selectedPages(items[index]!.selection), room);
      inlineBytes += laidOut.includedBytes ?? 0;
      blocks.push({ ...base, ...laidOut });
      continue;
    }
    if (kind === "image") {
      const found = pictures[index]!;
      const laidOut = layOutPicture(found, room, picturePolicy?.engine);
      const profile = picturePolicy?.hubSupportsNative ? getEngineImageProfile(picturePolicy.engine) : undefined;
      if (!picturePolicy?.hubSupportsNative || !profile) {
        inlineBytes += laidOut.includedBytes ?? 0;
        blocks.push({ ...base, ...laidOut });
        continue;
      }

      const size = selectedImageSize(items[index]!.selection);
      const mode = selectedImageMode(items[index]!.selection);
      const tier = picturePolicy.visionTier ?? profile.visionTier?.(picturePolicy.model);

      // Fail-closed Case A: OCR is still reading — cannot verify secrets yet.
      if (!found) {
        const omittedReason = picturePolicy.isPreview
          ? "The hub is checking this picture's text for secrets before sending the picture."
          : "The hub could not finish checking this picture's text for secrets in time, so the picture was not sent.";
        const image: AttachmentImageFacts = {
          ...laidOut.image,
          engine: picturePolicy.engine,
          reading: true,
          size,
          ...(tier ? { visionTier: tier } : {}),
          ...(picturePolicy.canSendNativeImage ? { secretCheckPending: true } : {}),
          pictureOmittedReason: omittedReason
        };
        blocks.push({
          ...base,
          deliveryMode: "metadata_only",
          imageDelivery: "none",
          image,
          note:
            !picturePolicy.isPreview && picturePolicy.canSendNativeImage
              ? omittedReason
              : laidOut.note
        });
        continue;
      }

      // Fail-closed Case B: Picture could not be opened or OCR failed.
      if (found.failure) {
        blocks.push({
          ...base,
          ...laidOut,
          imageDelivery: "none",
          image: {
            ...laidOut.image,
            engine: picturePolicy.engine,
            size,
            ...(tier ? { visionTier: tier } : {}),
            pictureOmittedReason: laidOut.note
          }
        });
        continue;
      }

      const baseImage: AttachmentImageFacts = {
        ...laidOut.image,
        engine: picturePolicy.engine,
        size,
        ...(tier ? { visionTier: tier } : {})
      };

      const omittedBlock = (
        omittedReason: string,
        extraImage: Partial<AttachmentImageFacts> = {},
        extraNote?: string
      ) => {
        if (laidOut.deliveryMode === "inline_text") {
          inlineBytes += laidOut.includedBytes ?? 0;
          blocks.push({
            ...base,
            ...laidOut,
            imageDelivery: "none",
            image: { ...baseImage, ...extraImage, pictureOmittedReason: omittedReason }
          });
          return;
        }
        const noTextPrefix = !found.text ? "No readable text was found in this picture. " : "";
        const note = extraNote ?? (room <= 0 && found.text ? laidOut.note : `${noTextPrefix}${omittedReason}`);
        blocks.push({
          ...base,
          deliveryMode: "metadata_only",
          imageDelivery: "none",
          image: { ...baseImage, ...extraImage, pictureOmittedReason: omittedReason },
          ...(note ? { note } : {})
        });
      };

      // Case C1: Unverified / stale capability probe (or model without image input).
      if (!picturePolicy.canSendNativeImage) {
        omittedBlock(
          picturePolicy.unverifiedReason ||
            `Pictures for ${profile.displayName} need a fresh live check for this CLI version, model and mode.`
        );
        continue;
      }

      // Case C2: User explicitly requested text only (`mode === "ocr"`).
      if (mode === "ocr") {
        omittedBlock("You chose text only for this picture.");
        continue;
      }

      // Case C3: Secret masking check (fail closed until Luka approves for this file & engine).
      let secretKey: string | undefined;
      let secretApproved = false;
      if (found.masked > 0) {
        secretKey = computePictureSecretApprovalKey({
          engine: picturePolicy.engine,
          attachmentId: blob.id,
          sha256: blob.sha256
        });
        secretApproved = Boolean(picturePolicy.secretApprovals?.has(secretKey));
        if (!secretApproved) {
          omittedBlock(
            "The hub hid something that looks like a secret in this picture's text, so the picture itself is held back.",
            { secretHeld: true, secretApprovalKey: secretKey }
          );
          continue;
        }
      }

      // Case C4: Check image count cap before decoding/copying.
      if (images.length >= profile.maxPerRequest) {
        omittedBlock(
          `${profile.displayName} allows at most ${profile.maxPerRequest} pictures per turn; this picture was left out.`
        );
        continue;
      }

      const copy = await opts.pictures.copy(blob, size, scope, { maxEdge: profile.maxEdgePx });
      if ("failure" in copy) {
        omittedBlock(imageFailureReason(copy.failure));
        continue;
      }

      const expectedCopy =
        found.width && found.height
          ? engineCopySize({ width: found.width, height: found.height }, size, profile.maxEdgePx)
          : undefined;
      const copyW = copy.width ?? expectedCopy?.width ?? 0;
      const copyH = copy.height ?? expectedCopy?.height ?? 0;
      const copyB64 = base64EncodedBytes(copy.bytes.byteLength);

      if (copyW <= 0 || copyH <= 0) {
        omittedBlock("This picture's size could not be read, so the picture was not sent.");
        continue;
      }
      if (copy.bytes.byteLength > profile.maxRawBytes) {
        omittedBlock(
          `This picture copy exceeds ${profile.displayName}'s ${profile.maxRawBytesLabel} limit, so the picture was not sent.`
        );
        continue;
      }
      if (copyW > profile.maxEdgePx || copyH > profile.maxEdgePx) {
        omittedBlock(`This picture exceeds ${profile.displayName}'s ${profile.maxEdgePx}px edge limit.`);
        continue;
      }
      if (nativeBase64Bytes + copyB64 > profile.totalMaxBase64Bytes) {
        omittedBlock(
          `Pictures reached ${profile.displayName}'s ${profile.totalMaxBase64Label} turn limit, so this picture was not sent.`
        );
        continue;
      }

      // Native picture delivery!
      const imageIndex = images.length + 1;
      nativeBase64Bytes += copyB64;
      const estimate = profile.estimateTokens(copyW, copyH, { model: picturePolicy.model, visionTier: tier });
      images.push({
        attachmentPosition: base.position,
        imageIndex,
        attachmentId: blob.id,
        filename: blob.filename,
        mimeType: copy.mime,
        width: copyW,
        height: copyH,
        bytes: copy.bytes
      });

      const includeText = mode !== "vision" && laidOut.deliveryMode === "inline_text";
      if (includeText) {
        inlineBytes += laidOut.includedBytes ?? 0;
      }
      const nativeNote =
        mode === "vision"
          ? found.animated
            ? "This picture moves. Only its first frame is sent."
            : undefined
          : includeText
            ? laidOut.note
            : found.text && room <= 0
              ? "The text limit of this message was reached, so only the picture was sent."
              : found.animated
                ? "This picture moves. Only its first frame is sent."
                : undefined;

      blocks.push({
        ...base,
        deliveryMode: includeText ? "inline_text" : "metadata_only",
        imageDelivery: "native",
        ...(includeText && laidOut.text !== undefined ? { text: laidOut.text, includedBytes: laidOut.includedBytes } : {}),
        ...(includeText && laidOut.truncated ? { truncated: true } : {}),
        ...(nativeNote ? { note: nativeNote } : {}),
        image: {
          engine: picturePolicy.engine,
          width: found.width,
          height: found.height,
          ...(found.animated ? { animated: true } : {}),
          masked: found.masked,
          ...(includeText && laidOut.image?.unsureLines ? { unsureLines: laidOut.image.unsureLines } : {}),
          copyWidth: copyW,
          copyHeight: copyH,
          copyMimeType: copy.mime,
          copyBytes: copy.bytes.byteLength,
          size,
          ...(tier ? { visionTier: tier } : {}),
          ...(estimate.tokens !== undefined ? { imageTokens: estimate.tokens } : {}),
          ...(estimate.costUnknown ? { imageTokensUnknown: true } : {}),
          imageIndex,
          ...(picturePolicy.transport ? { transport: picturePolicy.transport } : {}),
          ...(estimate.downscaled && estimate.processedWidth && estimate.processedHeight
            ? { downscaledByModel: { width: estimate.processedWidth, height: estimate.processedHeight } }
            : {}),
          ...(secretKey ? { secretHeld: true, secretApproved: true, secretApprovalKey: secretKey } : {})
        }
      });
      continue;
    }
    const plan = plans[index];
    if (plan && "reason" in plan) {
      metadataOnly(plan.reason);
      continue;
    }
    if (kind !== "text" && kind !== "code") {
      metadataOnly(
        kind === "binary" && /\.(txt|md|markdown|csv|tsv|log)$/i.test(blob.filename) ? "It is not readable UTF-8 text." : undefined
      );
      continue;
    }
    if (room <= 0) {
      metadataOnly(LIMIT_USED_NOTE);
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

  const receipts = blocks.map((block, index): MessageAttachmentReceipt => {
    const reason = metadataOnlyReasonForBlock(block);
    const { selection } = items[index]!;
    let receiptImage: AttachmentImageReceiptFacts | undefined;
    if (block.kind === "image" && (block.imageDelivery === "native" || block.image?.pictureOmittedReason || block.image?.secretApproved)) {
      receiptImage = {
        ...(block.image?.copyWidth ? { copyWidth: block.image.copyWidth } : {}),
        ...(block.image?.copyHeight ? { copyHeight: block.image.copyHeight } : {}),
        ...(block.image?.copyMimeType ? { copyMimeType: block.image.copyMimeType } : {}),
        ...(block.image?.copyBytes ? { copyBytes: block.image.copyBytes } : {}),
        ...(block.imageDelivery === "native" && picturePolicy?.transport ? { transport: picturePolicy.transport } : {}),
        ...(picturePolicy?.engine ? { engine: picturePolicy.engine } : {}),
        ...(block.image?.secretApproved ? { secretApproved: true } : {}),
        ...(block.image?.pictureOmittedReason ? { omittedReason: block.image.pictureOmittedReason } : {}),
        ...(block.image?.downscaledByModel ? { downscaledByModel: block.image.downscaledByModel } : {})
      };
    }
    return {
      attachmentId: block.attachmentId,
      ...(items[index]!.clientItemId ? { clientItemId: items[index]!.clientItemId } : {}),
      position: block.position,
      filename: block.filename,
      mimeType: block.mimeType,
      sizeBytes: block.sizeBytes,
      sha256: blobs[index]!.sha256,
      kind: block.kind,
      deliveryMode: block.deliveryMode,
      ...(block.imageDelivery ? { imageDelivery: block.imageDelivery } : {}),
      ...(block.truncated ? { truncated: true } : {}),
      ...(block.document ? { document: block.document } : {}),
      ...(receiptImage ? { image: receiptImage } : {}),
      ...(reason ? { reason } : {}),
      ...(selection ? { selection } : {})
    };
  });
  return { receipts, envelope: { blocks, totalBytes, inlineBytes }, images, unassignedBlobIds };
}

export const GROK_FILES_UNSUPPORTED_REASON =
  "Grok cannot receive files. Pick Claude, Codex or Antigravity, or remove the files.";

/**
 * Builds the read-only "What the agent sees" preview from the exact same preparation
 * and prompt-building functions used during Send.
 */
export async function buildAttachmentSendPreview(opts: {
  storage: AttachmentStorage;
  documents: DocumentReader;
  pictures: PictureReader;
  picturePolicy?: PictureDeliveryPolicy;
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
    documents: opts.documents,
    pictures: opts.pictures,
    pictureWaitMs: PICTURE_WAIT_PREVIEW_MS,
    ...(opts.picturePolicy ? { picturePolicy: { ...opts.picturePolicy, isPreview: true } } : {}),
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
      imageDelivery: block.kind === "image" ? "none" : undefined,
      image: block.kind === "image" && block.image ? { ...block.image, imageTokens: undefined, imageIndex: undefined } : block.image,
      text: undefined,
      parts: undefined,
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
    const imageTokens = block.imageDelivery === "native" ? (block.image?.imageTokens ?? 0) : 0;
    return {
      ...block,
      formattedBlock,
      estimatedTokens: estimateAttachmentTokens(formattedBlock) + imageTokens,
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
 * approval key for this engine, ordered files, selections, and native image state.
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
      const native = heavy.nativeImageCount ?? 0;
      if (native <= 0) {
        parts.push(`the text of ${heavy.imageCount} pictures`);
      } else if (native === heavy.imageCount) {
        parts.push(`${heavy.imageCount} pictures`);
      } else {
        const textOnly = heavy.imageCount - native;
        parts.push(`${native} picture${native === 1 ? "" : "s"} and the text of ${textOnly} more`);
      }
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
