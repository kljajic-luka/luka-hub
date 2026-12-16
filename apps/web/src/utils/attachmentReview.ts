import type {
  AttachmentHeavySendCheck,
  AttachmentPreviewBlock,
  AttachmentSendPreview
} from "@luka-ai-hub/core/attachments";
import { formatTokensShort } from "./cacheState.ts";

/** Added-token estimate below this stays quiet unless files are cut, name-only, or unsupported. */
export const ATTACHMENT_HINT_MIN_TOKENS = 1_000;

export interface AttachmentCostHint {
  kind: "unsupported" | "heavy" | "estimate" | "metadata_only";
  tone: "attention" | "neutral";
  text: string;
}

/**
 * Summarizes the cost and delivery of ready draft attachments in plain words,
 * marked as an estimate and shown only when it helps.
 */
export function buildAttachmentCostHint(
  preview: AttachmentSendPreview | null | undefined,
  opts?: { engineLabel?: string }
): AttachmentCostHint | null {
  if (!preview || preview.blocks.length === 0) return null;

  if (!preview.supported) {
    return {
      kind: "unsupported",
      tone: "attention",
      text:
        preview.unsupportedReason ||
        `${opts?.engineLabel || "This agent"} cannot receive files. Pick Claude, Codex or Antigravity.`
    };
  }

  const deliveredCount = preview.blocks.filter(
    (b) => b.deliveryMode === "inline_text" || b.imageDelivery === "native"
  ).length;
  const cutCount = preview.blocks.filter((b) => b.deliveryMode === "inline_text" && b.truncated).length;
  const nameOnlyCount = preview.blocks.filter(
    (b) => b.deliveryMode === "metadata_only" && b.imageDelivery !== "native"
  ).length;
  const tokenStr = `~${formatTokensShort(preview.estimatedAddedTokens)} added tokens (est.)`;

  if (preview.heavy.required) {
    const parts: string[] = [];
    if (preview.heavy.reasons.includes("tokens")) parts.push(tokenStr);
    if (preview.heavy.reasons.includes("images")) {
      const native = preview.heavy.nativeImageCount ?? 0;
      parts.push(
        native <= 0 ? `text of ${preview.heavy.imageCount} pictures` : `${preview.heavy.imageCount} pictures`
      );
    }
    if (cutCount > 0) parts.push(`${cutCount} cut`);
    if (nameOnlyCount > 0) parts.push(`${nameOnlyCount} name only`);
    return {
      kind: "heavy",
      tone: "attention",
      text: `${parts.join(" · ")} — Send asks once`
    };
  }

  if (deliveredCount > 0 && (preview.estimatedAddedTokens >= ATTACHMENT_HINT_MIN_TOKENS || cutCount > 0 || nameOnlyCount > 0)) {
    const parts = [tokenStr];
    if (cutCount > 0) parts.push(`${cutCount} first part only`);
    if (nameOnlyCount > 0) parts.push(`${nameOnlyCount} name only`);
    return {
      kind: "estimate",
      tone: "neutral",
      text: parts.join(" · ")
    };
  }

  if (deliveredCount === 0 && nameOnlyCount > 0) {
    return {
      kind: "metadata_only",
      tone: "neutral",
      text:
        nameOnlyCount === 1
          ? `Name only (${preview.blocks[0]!.filename})`
          : `Name only (${nameOnlyCount} files)`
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
