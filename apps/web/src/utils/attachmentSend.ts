import { fileMarkLabel } from "@luka-ai-hub/core/fileMarks";
import {
  computePictureSecretApprovalKey,
  describeAttachmentDelivery,
  receiptDeliveryLabel,
  type AttachmentDraftItemState,
  type AttachmentFileKind,
  type AttachmentSendItemInput,
  type MessageAttachmentReceipt
} from "@luka-ai-hub/core/attachments";
export { receiptDeliveryLabel };

const FUTURE_WORDS: Record<string, string> = {
  "Picture and first part of text": "Will send the picture and the first part of its text",
  "Picture and text": "Will send the picture and its text",
  "Picture only": "Will send the picture only",
  "First part of its text": "Will send the first part of its text",
  "Text only": "Will send its text only",
  "Name only": "Will send the name only",
  "First part sent": "Will send the first part",
  "Text sent": "Will send its text"
};

/**
 * What a file in the draft will do, in the future tense (ADR 0064 §9 addendum, iPhone audit F60):
 * before Send nothing has gone, so a tile never says "sent". The receipt keeps the past words.
 */
export function previewDeliveryLabel(block: Parameters<typeof receiptDeliveryLabel>[0]): string {
  const past = receiptDeliveryLabel(block);
  const fixed = FUTURE_WORDS[past];
  if (fixed) return fixed;
  const ofPages = /^(\d+) of (\d+) pages sent$/.exec(past);
  if (ofPages) return `Will send ${ofPages[1]} of ${ofPages[2]} pages`;
  const pages = /^Pages? (.+) sent$/.exec(past);
  if (pages) return `Will send page${past.startsWith("Pages") ? "s" : ""} ${pages[1]}`;
  return past;
}
import type { ThreadMessage } from "../types.ts";
import { isPictureFile } from "./attachmentPictures.ts";
import type { AttachmentStripState, AttachmentTileView, StripTransitionResult } from "./attachmentTileStrip.ts";

/** The files of one send, frozen from the tiles when he presses Send (ADR 0064). */
export interface AttachmentSendFiles {
  items: AttachmentSendItemInput[];
  /** Shown on his message until the hub's own receipts arrive. */
  receipts: MessageAttachmentReceipt[];
  /** The receipts come from the tiles: what the agent gets of each file is not known yet. */
  provisional?: boolean;
  /** Explicit consent keys for masked pictures attached in this send/retry/queue item. */
  pictureSecretApprovals?: string[];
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

/** One line for his message in a list: his words, else its files, else what he marked. */
export function sentMessageLabel({ content, metadata }: Pick<ThreadMessage, "content" | "metadata">): string {
  const mark = metadata?.fileMarks?.marks[0];
  return content || attachmentSendLabel(metadata?.attachments ?? []) || (mark ? fileMarkLabel(mark) : "");
}

/** What did not go along, said after Send as it was said before it. Null: nothing to add. */
export function receiptOmission(receipt: MessageAttachmentReceipt): string | null {
  if (receipt.kind === "image") {
    const delivery = describeAttachmentDelivery(receipt);
    if (delivery.kind === "picture_and_text") {
      if (receipt.truncated) return "The agent got this picture and the first part of its text.";
      if (receipt.image?.secretApproved) return "You approved sending this picture even though secret-like text was found.";
      if (receipt.image?.downscaledByModel) {
        const who =
          receipt.image.engine === "codex"
            ? "Codex"
            : receipt.image.engine === "antigravity"
              ? "Antigravity"
              : "Claude";
        return `${who} read this picture at ${receipt.image.downscaledByModel.width} × ${receipt.image.downscaledByModel.height} px after automatic scaling.`;
      }
      return null;
    }
    if (delivery.kind === "picture_only") {
      return "The agent got this picture without extracted text.";
    }
    if (delivery.kind === "text_only") {
      return receipt.image?.omittedReason
        ? `The agent got the text the hub read in this picture, not the picture itself. ${receipt.image.omittedReason}`
        : "The agent got the text the hub read in this picture, not the picture itself.";
    }
    return receipt.reason ?? receipt.image?.omittedReason ?? null;
  }
  if (receipt.deliveryMode === "metadata_only") return receipt.reason ?? null;
  const { pageCount, sentPages, omittedPages } = receipt.document ?? {};
  if (!pageCount || !sentPages || !omittedPages) return null;
  return `The agent got ${/[,-]/.test(sentPages) ? "pages" : "page"} ${sentPages} of ${pageCount}. It was told the others are missing.`;
}

/** Keeps only masked-picture approvals matching the selected engine and ordered attachments. */
export function filterPictureSecretApprovals(
  keys: readonly string[],
  engine: string,
  items: readonly Pick<AttachmentSendItemInput, "attachmentId">[]
): string[] {
  if (keys.length === 0 || items.length === 0 || !engine) return [];
  const ids = new Set(items.map((item) => item.attachmentId));
  const out: string[] = [];
  const seen = new Set<string>();
  const prefix = `picsec:v1:${engine}:`;
  for (const key of keys) {
    if (!key.startsWith(prefix) || seen.has(key)) continue;
    const rest = key.slice(prefix.length);
    const sep = rest.indexOf(":");
    const attachmentId = sep >= 0 ? rest.slice(0, sep) : "";
    if (!attachmentId || !ids.has(attachmentId)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/** Rebuilds per-engine consent keys from sent receipts so retries/edits keep consent without cross-engine leaks. */
export function pictureSecretApprovalsFromReceipts(
  receipts: readonly MessageAttachmentReceipt[],
  engine: string
): string[] {
  if (!engine || receipts.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const receipt of receipts) {
    if (!receipt.image?.secretApproved || receipt.image.engine !== engine || !receipt.sha256) continue;
    const key = computePictureSecretApprovalKey({
      engine,
      attachmentId: receipt.attachmentId,
      sha256: receipt.sha256
    });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/** Above this the viewer offers a download and does not fetch the file by itself. */
export const RECEIPT_PREVIEW_MAX_BYTES = 10 * 1024 * 1024;
export const RECEIPT_TEXT_PREVIEW_BYTES = 200 * 1024;

export function receiptPreviewKind(receipt: Pick<MessageAttachmentReceipt, "kind" | "sizeBytes">): "text" | "image" | "none" {
  if (receipt.sizeBytes > RECEIPT_PREVIEW_MAX_BYTES) return "none";
  if (receipt.kind === "text" || receipt.kind === "code") return "text";
  return receipt.kind === "image" ? "image" : "none";
}

/** Collapse the files on a sent message from three, or from two on a narrow phone (decision D7). */
export function collapsesSentFiles(count: number, narrow: boolean): boolean {
  return count >= 3 || (narrow && count >= 2);
}

const RECEIPT_KIND_WORDS: Record<string, [string, string]> = {
  image: ["picture", "pictures"],
  pdf: ["PDF", "PDFs"],
  text: ["text", "texts"],
  code: ["code file", "code files"],
  ooxml: ["document", "documents"]
};

/**
 * One line for a group of sent files (iPhone audit S24): how many, of what kind, and the worst
 * thing that happened to any of them. A downgrade (name only, first part) is always named.
 */
export function sentFilesSummary(
  receipts: readonly (Parameters<typeof receiptDeliveryLabel>[0] & { kind?: string })[],
  sending: boolean
): string {
  const kinds = new Map<string, number>();
  for (const r of receipts) {
    const key = r.kind && RECEIPT_KIND_WORDS[r.kind] ? r.kind : "file";
    kinds.set(key, (kinds.get(key) ?? 0) + 1);
  }
  const kindText = [...kinds.entries()]
    .map(([kind, n]) => {
      const [one, many] = RECEIPT_KIND_WORDS[kind] ?? ["file", "files"];
      return `${n} ${n === 1 ? one : many}`;
    })
    .join(", ");
  const parts = [`${receipts.length} files`, kindText];
  if (!sending) {
    const labels = receipts.map((r) => receiptDeliveryLabel(r));
    const nameOnly = labels.filter((l) => l === "Name only").length;
    const firstPart = labels.filter((l) => /first part/i.test(l)).length;
    const pictureOnly = labels.filter((l) => l === "Picture only").length;
    if (nameOnly) parts.push(`${nameOnly} name only`);
    if (firstPart) parts.push(`${firstPart} cut short`);
    if (pictureOnly) parts.push(`${pictureOnly} picture only`);
  }
  return parts.join(" · ");
}
