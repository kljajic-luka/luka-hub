import {
  ATTACHMENT_WARN_ADDED_TOKENS,
  ATTACHMENT_WARN_IMAGE_COUNT,
  ATTACHMENT_WARN_MOBILE_BYTES,
  type AttachmentHeavySendCheck
} from "@luka-ai-hub/core/attachments";
import { AlertTriangle, UploadCloud } from "lucide-react";
import { formatTileBytes } from "../../utils/attachmentTileStrip.ts";
import { formatTokensShort } from "../../utils/cacheState.ts";
import { ConfirmSheet } from "./ConfirmSheet.tsx";

export interface HeavySendPromptState {
  heavy: AttachmentHeavySendCheck;
  engine: string;
  engineLabel: string;
  actionLabel: "Send anyway" | "Queue anyway" | "Continue anyway" | "Retry anyway";
  /** The exact words this yes sends (ADR 0075 F55). Left out where the words are already in the thread. */
  words?: string;
  onConfirm: () => void;
  onReviewFiles?: () => void;
  onCancel: () => void;
}

/**
 * Calm one-step confirmation when attachments cross 10,000 estimated added tokens or 10 images.
 * Offers at most 3 choices and renders as a portal overlay so the native iOS bar hides under it.
 */
export function HeavySendDialog({ prompt }: { prompt: HeavySendPromptState | null }) {
  const reasons = prompt?.heavy.reasons ?? [];
  const summaryParts: string[] = [];
  if (prompt && reasons.includes("tokens")) {
    summaryParts.push(
      `about ${formatTokensShort(prompt.heavy.estimatedAddedTokens)} added tokens (est., over ${formatTokensShort(ATTACHMENT_WARN_ADDED_TOKENS)})`
    );
  }
  if (prompt && reasons.includes("images")) {
    const native = prompt.heavy.nativeImageCount ?? 0;
    summaryParts.push(
      native > 0
        ? `${prompt.heavy.imageCount} pictures (over ${ATTACHMENT_WARN_IMAGE_COUNT})`
        : `the text of ${prompt.heavy.imageCount} pictures (over ${ATTACHMENT_WARN_IMAGE_COUNT})`
    );
  }

  return (
    <ConfirmSheet
      open={Boolean(prompt)}
      onCancel={() => prompt?.onCancel()}
      marker="data-heavy-send-dialog"
      icon={<AlertTriangle aria-hidden className="h-4 w-4 shrink-0 text-attention" />}
      title="Check before sending"
      closeLabel="Cancel heavy send"
    >
      {prompt && (
        <>
          <p className="text-ui text-fg-2">
            Sending to <span className="font-medium text-fg">{prompt.engineLabel}</span> adds{" "}
            {summaryParts.join(" and ")}.{" "}
            {!prompt.words
              ? "Your yes applies only to these files, order and engine."
              : "Your yes applies only to these words, files, order and engine."}
          </p>
          {prompt.words ? (
            <blockquote
              data-heavy-send-words
              className="mt-3 line-clamp-3 whitespace-pre-wrap break-words border-l-2 border-hairline-strong pl-3 text-ui text-fg"
            >
              {prompt.words}
            </blockquote>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              data-heavy-send-cancel
              onClick={prompt.onCancel}
              className="btn btn-ghost btn-sm hit-44"
            >
              Cancel
            </button>
            {prompt.onReviewFiles && (
              <button
                type="button"
                data-heavy-send-review
                onClick={prompt.onReviewFiles}
                className="btn btn-ghost btn-sm hit-44"
              >
                Review files
              </button>
            )}
            <button
              type="button"
              data-heavy-send-confirm
              onClick={prompt.onConfirm}
              className="btn btn-primary btn-sm hit-44"
            >
              {prompt.actionLabel}
            </button>
          </div>
        </>
      )}
    </ConfirmSheet>
  );
}

export interface MobileUploadPromptState {
  totalBytes: number;
  fileCount: number;
  firstFilename: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Stops mobile uploads above 25 MB before the first byte leaves the device.
 */
export function MobileUploadConfirmDialog({ prompt }: { prompt: MobileUploadPromptState | null }) {
  return (
    <ConfirmSheet
      open={Boolean(prompt)}
      onCancel={() => prompt?.onCancel()}
      marker="data-mobile-upload-dialog"
      icon={<UploadCloud aria-hidden className="h-4 w-4 shrink-0 text-attention" />}
      title="Large mobile upload"
      closeLabel="Cancel large upload"
    >
      {prompt && (
        <>
          <p className="text-ui text-fg-2">
            {prompt.fileCount === 1
              ? `${prompt.firstFilename} is ${formatTileBytes(prompt.totalBytes)}`
              : `${prompt.fileCount} files total ${formatTileBytes(prompt.totalBytes)}`}
            , over the {formatTileBytes(ATTACHMENT_WARN_MOBILE_BYTES)} mobile limit. Nothing has been
            uploaded yet.
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              data-mobile-upload-cancel
              onClick={prompt.onCancel}
              className="btn btn-ghost btn-sm hit-44"
            >
              Cancel
            </button>
            <button
              type="button"
              data-mobile-upload-confirm
              onClick={prompt.onConfirm}
              className="btn btn-primary btn-sm hit-44"
            >
              Upload {formatTileBytes(prompt.totalBytes)}
            </button>
          </div>
        </>
      )}
    </ConfirmSheet>
  );
}
