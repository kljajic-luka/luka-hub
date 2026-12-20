import type {
  AttachmentDraftSelection,
  AttachmentHeavySendCheck,
  AttachmentPreviewBlock,
  AttachmentSendPreview
} from "@luka-ai-hub/core/attachments";
import { isPreviewBlockStale } from "./attachmentPages.ts";

/** Added-token estimate below this stays quiet unless files are cut, name-only, or unsupported. */
export const ATTACHMENT_HINT_MIN_TOKENS = 1_000;

/** Engines whose preview must match the selected engine explicitly (ADR 0064 §9, F55). */
const CONCRETE_ENGINES: ReadonlySet<string> = new Set(["claude", "codex", "antigravity", "grok"]);

/** Short reason shown beside an engine that cannot receive attachments (F62). */
export const ENGINE_CANNOT_TAKE_FILES_SHORT = "Can't take files";

export interface AttachmentCostHint {
  kind: "unsupported" | "heavy" | "estimate" | "metadata_only";
  tone: "attention" | "neutral";
  text: string;
}

export interface PreviewOmissionCounts {
  cutCount: number;
  nameOnlyCount: number;
}

/** Counts blocks whose text is cut short or whose contents will not be included at all. */
export function previewOmissionCounts(preview: AttachmentSendPreview | null | undefined): PreviewOmissionCounts {
  if (!preview || !preview.supported || preview.blocks.length === 0) {
    return { cutCount: 0, nameOnlyCount: 0 };
  }
  const cutCount = preview.blocks.filter((b) => b.deliveryMode === "inline_text" && b.truncated).length;
  const nameOnlyCount = preview.blocks.filter(
    (b) => b.deliveryMode === "metadata_only" && b.imageDelivery !== "native"
  ).length;
  return { cutCount, nameOnlyCount };
}

/** Plain-word incompatibility hint shown next to disabled Send even before a preview returns (F62). */
export function unsupportedEngineHint(engineLabel: string, reason?: string | null): AttachmentCostHint {
  return {
    kind: "unsupported",
    tone: "attention",
    text:
      reason ||
      `${engineLabel || "This agent"} cannot receive files. Pick Claude, Codex or Antigravity, or remove the files.`
  };
}

/**
 * True only when `preview` describes this exact engine, ordered files, and page/image choices.
 * Rejects stale previews after an engine switch, reorder, or page choice (F55, M10).
 */
export function previewMatchesSend(
  preview: AttachmentSendPreview | null | undefined,
  selectedAgent: string,
  items: readonly { attachmentId: string; selection?: AttachmentDraftSelection | null }[]
): preview is AttachmentSendPreview {
  if (!preview || preview.blocks.length !== items.length) return false;
  if (CONCRETE_ENGINES.has(selectedAgent) && preview.engine !== selectedAgent) return false;
  return items.every((item, idx) => {
    const block = preview.blocks[idx];
    return Boolean(block && block.attachmentId === item.attachmentId && !isPreviewBlockStale(block, item.selection));
  });
}

function omissionParts({ cutCount, nameOnlyCount }: PreviewOmissionCounts): string[] {
  const parts: string[] = [];
  if (cutCount > 0) parts.push(`${cutCount} cut short`);
  if (nameOnlyCount > 0) parts.push(`${nameOnlyCount} name only`);
  return parts;
}

/**
 * Summarizes the delivery of ready draft attachments in plain words before Send (F63).
 * Raw token estimates live in the preview sheet and the heavy-send confirmation, never here,
 * and file names never leak into the status line. Thresholds stay unchanged.
 */
export function buildAttachmentCostHint(
  preview: AttachmentSendPreview | null | undefined,
  opts?: { engineLabel?: string }
): AttachmentCostHint | null {
  if (!preview || preview.blocks.length === 0) return null;

  if (!preview.supported) {
    return unsupportedEngineHint(opts?.engineLabel || "This agent", preview.unsupportedReason);
  }

  const deliveredCount = preview.blocks.filter(
    (b) => b.deliveryMode === "inline_text" || b.imageDelivery === "native"
  ).length;
  const omissions = previewOmissionCounts(preview);
  const omissionText = omissionParts(omissions);

  if (preview.heavy.required) {
    const parts: string[] = [];
    if (preview.heavy.reasons.includes("tokens")) parts.push("Large files");
    if (preview.heavy.reasons.includes("images")) {
      const native = preview.heavy.nativeImageCount ?? 0;
      parts.push(
        native <= 0 ? `Text of ${preview.heavy.imageCount} pictures` : `${preview.heavy.imageCount} pictures`
      );
    }
    parts.push(...omissionText);
    return {
      kind: "heavy",
      tone: "attention",
      text: `${parts.join(" · ")} — Send asks once`
    };
  }

  if (
    deliveredCount > 0 &&
    (preview.estimatedAddedTokens >= ATTACHMENT_HINT_MIN_TOKENS ||
      omissions.cutCount > 0 ||
      omissions.nameOnlyCount > 0)
  ) {
    const parts: string[] = [];
    if (preview.estimatedAddedTokens >= ATTACHMENT_HINT_MIN_TOKENS) parts.push("Larger files");
    parts.push(...omissionText);
    return {
      kind: "estimate",
      tone: "neutral",
      text: parts.join(" · ")
    };
  }

  if (deliveredCount === 0 && omissions.nameOnlyCount > 0) {
    return {
      kind: "metadata_only",
      tone: "neutral",
      text:
        omissions.nameOnlyCount === 1
          ? "Name only for 1 file"
          : `Name only for ${omissions.nameOnlyCount} files`
    };
  }

  return null;
}

/** Finds the preview block matching a tile by attachmentId (and position fallback). */
export function findPreviewBlock(
  preview: AttachmentSendPreview | null | undefined,
  attachmentId: string | null | undefined
): AttachmentPreviewBlock | null {
  if (!preview || !attachmentId) return null;
  return preview.blocks.find((block) => block.attachmentId === attachmentId) ?? null;
}

/** Reads a 409 `heavy_send_confirmation_required` payload returned by the hub. */
export function extractHeavySendError(
  body: unknown
): { heavy: AttachmentHeavySendCheck; engine: string } | null {
  if (!body || typeof body !== "object") return null;
  const rec = body as Record<string, unknown>;
  if (rec.code !== "heavy_send_confirmation_required") return null;
  const heavy = rec.heavy as Record<string, unknown> | undefined;
  if (!heavy || typeof heavy !== "object" || typeof heavy.approvalKey !== "string") return null;
  return {
    heavy: heavy as unknown as AttachmentHeavySendCheck,
    engine: typeof rec.engine === "string" && rec.engine ? rec.engine : "claude"
  };
}

/** True only when Luka's saved yes matches the exact files, order, selection, and engine. */
export function isHeavySendApprovalValid(
  approvedKey: string | null | undefined,
  preview: AttachmentSendPreview | null | undefined
): boolean {
  if (!preview || !preview.heavy.required) return true;
  return Boolean(approvedKey && approvedKey === preview.heavy.approvalKey);
}

/**
 * What one "Send anyway" was given for (ADR 0064 §9, extended by ADR 0075 F55): these words,
 * in this draft, to this engine, with these files in this order. The yes sends exactly this
 * once; anything that changed since asks again.
 */
export interface HeavySendConsent {
  approvalKey: string;
  draftKey: string;
  words: string;
  engine: string;
  files: string;
}

/** The ordered files and their page choices, as one comparable string. */
export function heavySendFilesSignature(
  items: readonly { attachmentId: string; selection?: unknown }[]
): string {
  return JSON.stringify(items.map((item) => [item.attachmentId, item.selection ?? null]));
}

/** True only when the send now is the one the yes was given for. */
export function heavySendConsentHolds(
  consent: HeavySendConsent | null | undefined,
  now: Omit<HeavySendConsent, "approvalKey">
): consent is HeavySendConsent {
  return Boolean(
    consent &&
      consent.draftKey === now.draftKey &&
      consent.words === now.words &&
      consent.engine === now.engine &&
      consent.files === now.files
  );
}
