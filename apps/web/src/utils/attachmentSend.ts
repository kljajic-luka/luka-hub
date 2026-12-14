import {
  parsePageRange,
  type AttachmentDraftItemState,
  type AttachmentFileKind,
  type AttachmentImageFacts,
  type AttachmentSendItemInput,
  type MessageAttachmentReceipt
} from "@luka-ai-hub/core/attachments";
import { isPictureFile } from "./attachmentPictures.ts";
import type { AttachmentStripState, AttachmentTileView, StripTransitionResult } from "./attachmentTileStrip.ts";

/** The files of one send, frozen from the tiles when he presses Send (ADR 0064). */
export interface AttachmentSendFiles {
  items: AttachmentSendItemInput[];
  /** Shown on his message until the hub's own receipts arrive. */
  receipts: MessageAttachmentReceipt[];
  /** The receipts come from the tiles: what the agent gets of each file is not known yet. */
  provisional?: boolean;
}

export type AttachmentSendPlan =
  | { status: "none" }
  | ({ status: "ready" } & AttachmentSendFiles)
  /** Nothing is sent, and `message` says why. */
  | { status: "waiting" | "blocked"; message: string };

const IN_FLIGHT: ReadonlySet<AttachmentDraftItemState> = new Set(["pending_local", "uploading", "paused"]);

function optimisticKind(tile: AttachmentTileView): AttachmentFileKind {
  const mime = tile.item.mimeType.toLowerCase();
  if (isPictureFile(mime)) return "image";
  if (mime === "application/pdf") return "pdf";
  return mime.startsWith("text/") ? "text" : "binary";
}

export function planAttachmentSend(tiles: readonly AttachmentTileView[]): AttachmentSendPlan {
  if (tiles.length === 0) return { status: "none" };
  const stuck = tiles.find((t) => !IN_FLIGHT.has(t.item.state) && t.item.state !== "ready" && t.item.state !== "redacted");
  if (stuck) {
    const name = stuck.item.filename;
    const message =
      stuck.item.state === "quarantined"
        ? `${name} needs your review before it can be sent.`
        : stuck.item.state === "blocked"
          ? `${name} was blocked. Remove it to send.`
          : `${name} did not upload. Retry it or remove it to send.`;
    return { status: "blocked", message };
  }
  const items: AttachmentSendItemInput[] = [];
  const receipts: MessageAttachmentReceipt[] = [];
  for (const tile of tiles) {
    const { item } = tile;
    if (tile.isPlaceholder || IN_FLIGHT.has(item.state) || !item.attachmentId) {
      const paused = item.state === "paused";
      return {
        status: "waiting",
        message: paused ? `${item.filename} is paused. Resume or remove it to send.` : `${item.filename} is still uploading. Send again when it is done.`
      };
    }
    items.push({
      attachmentId: item.attachmentId,
      clientItemId: item.clientItemId,
      ...(item.selection ? { selection: item.selection } : {})
    });
    receipts.push({
      attachmentId: item.attachmentId,
      clientItemId: item.clientItemId,
      position: receipts.length + 1,
      filename: item.filename,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      sha256: item.sha256 ?? "",
      kind: optimisticKind(tile),
      deliveryMode: "metadata_only",
      ...(item.selection ? { selection: item.selection } : {})
    });
  }
  return { status: "ready", items, receipts, provisional: true };
}

/** Takes the sent tiles out. One added while the send was on its way stays. */
export function removeSentTiles(state: AttachmentStripState, sent: ReadonlySet<string>): StripTransitionResult {
  const gone = state.tiles.filter((t) => sent.has(t.item.clientItemId));
  if (gone.length === 0) return { state, revokedUrls: [] };
  const tiles = state.tiles.filter((t) => !sent.has(t.item.clientItemId));
  const undoUrl = state.undo?.tile.previewUrl;
  const kept = new Set([...tiles.map((t) => t.previewUrl), undoUrl]);
  return {
    state: {
      ...state,
      tiles,
      viewerItemId: state.viewerItemId && sent.has(state.viewerItemId) ? null : state.viewerItemId,
      announcement: gone.length === 1 ? "File sent" : `${gone.length} files sent`
    },
    revokedUrls: gone.flatMap((t) => (t.previewUrl?.startsWith("blob:") && !kept.has(t.previewUrl) ? [t.previewUrl] : []))
  };
}

/** A name for a message without words: its first file, and how many more. */
export function attachmentSendLabel(receipts: readonly { filename: string }[]): string {
  const [first, ...rest] = receipts;
  return first ? `${first.filename}${rest.length ? ` and ${rest.length} more` : ""}` : "";
}

/** What went to the agent. It does not claim the agent read it: the turn can still fail. */
export function receiptDeliveryLabel(
  receipt: Pick<MessageAttachmentReceipt, "deliveryMode" | "truncated" | "document" | "selection"> & {
    kind?: AttachmentFileKind;
    image?: AttachmentImageFacts;
  }
): string {
  if (receipt.image?.reading) return "Reading text…";
  if (receipt.deliveryMode === "metadata_only") return "Name only";
  // The picture itself never goes along yet, and no label may sound as if it did.
  if (receipt.kind === "image") return receipt.truncated ? "First part of its text" : "Text only";
  if (receipt.truncated) return "First part sent";
  const { pageCount, sentPages, omittedPages } = receipt.document ?? {};
  if (!pageCount || !sentPages || !omittedPages) return "Text sent";
  const count = parsePageRange(sentPages)?.length ?? 0;
  if (sentPages.length > 9) return `${count} of ${pageCount} pages sent`;
  return `Page${count === 1 ? "" : "s"} ${sentPages} sent`;
}

/** What did not go along, said after Send as it was said before it. Null: nothing to add. */
export function receiptOmission(receipt: MessageAttachmentReceipt): string | null {
  if (receipt.deliveryMode === "metadata_only") return receipt.reason ?? null;
  if (receipt.kind === "image") return "The agent got the text the hub read in this picture, not the picture itself.";
  const { pageCount, sentPages, omittedPages } = receipt.document ?? {};
  if (!pageCount || !sentPages || !omittedPages) return null;
  return `The agent got ${/[,-]/.test(sentPages) ? "pages" : "page"} ${sentPages} of ${pageCount}. It was told the others are missing.`;
}

/** Above this the viewer offers a download and does not fetch the file by itself. */
export const RECEIPT_PREVIEW_MAX_BYTES = 10 * 1024 * 1024;
export const RECEIPT_TEXT_PREVIEW_BYTES = 200 * 1024;

export function receiptPreviewKind(receipt: Pick<MessageAttachmentReceipt, "kind" | "sizeBytes">): "text" | "image" | "none" {
  if (receipt.sizeBytes > RECEIPT_PREVIEW_MAX_BYTES) return "none";
  if (receipt.kind === "text" || receipt.kind === "code") return "text";
  return receipt.kind === "image" ? "image" : "none";
}
