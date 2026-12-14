import * as Dialog from "@radix-ui/react-dialog";
import {
  ATTACHMENT_WARN_ADDED_TOKENS,
  ATTACHMENT_WARN_IMAGE_COUNT,
  ATTACHMENT_WARN_MOBILE_BYTES,
  type AttachmentHeavySendCheck
} from "@luka-ai-hub/core/attachments";
import { AlertTriangle, UploadCloud, X } from "lucide-react";
import { formatTileBytes } from "../../utils/attachmentTileStrip.ts";
import { formatTokensShort } from "../../utils/cacheState.ts";
import { SheetGrabber } from "../SheetGrabber.tsx";

export interface HeavySendPromptState {
  heavy: AttachmentHeavySendCheck;
  engine: string;
  engineLabel: string;
  actionLabel: "Send anyway" | "Queue anyway" | "Continue anyway" | "Retry anyway";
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
    <Dialog.Root
      open={Boolean(prompt)}
      onOpenChange={(open) => {
        if (!open && prompt) prompt.onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          data-heavy-send-dialog
          aria-describedby={undefined}
          className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl bg-surface-overlay px-5 pb-5 pt-2 shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-15rem)] sm:top-[16vh] sm:w-[30rem] sm:rounded-xl sm:pt-5"
        >
          <SheetGrabber className="sm:hidden" />
          {prompt && (
            <>
              <div className="flex items-center justify-between gap-2 pb-2 pt-2 sm:pt-0">
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle aria-hidden className="h-4 w-4 shrink-0 text-attention" />
                  <Dialog.Title className="truncate text-title font-semibold tracking-[-0.01em] text-fg">
                    Check before sending
                  </Dialog.Title>
                </div>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Cancel heavy send"
                    className="btn-icon btn-icon-sm hit-44"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </Dialog.Close>
              </div>

              <p className="text-ui text-fg-2">
                Sending to <span className="font-medium text-fg">{prompt.engineLabel}</span> adds{" "}
                {summaryParts.join(" and ")}. Your yes applies only to these files, order and engine.
              </p>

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
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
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
    <Dialog.Root
      open={Boolean(prompt)}
      onOpenChange={(open) => {
        if (!open && prompt) prompt.onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          data-mobile-upload-dialog
          aria-describedby={undefined}
          className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl bg-surface-overlay px-5 pb-5 pt-2 shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-15rem)] sm:top-[16vh] sm:w-[30rem] sm:rounded-xl sm:pt-5"
        >
          <SheetGrabber className="sm:hidden" />
          {prompt && (
            <>
              <div className="flex items-center justify-between gap-2 pb-2 pt-2 sm:pt-0">
                <div className="flex min-w-0 items-center gap-2">
                  <UploadCloud aria-hidden className="h-4 w-4 shrink-0 text-attention" />
                  <Dialog.Title className="truncate text-title font-semibold tracking-[-0.01em] text-fg">
                    Large mobile upload
                  </Dialog.Title>
                </div>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Cancel large upload"
                    className="btn-icon btn-icon-sm hit-44"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </Dialog.Close>
              </div>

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
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
