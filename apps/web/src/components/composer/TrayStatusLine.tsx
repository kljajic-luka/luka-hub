import { holdNativeKeyboard } from "../../utils/nativeComposer.ts";
import type { ComposerStatus } from "../../utils/composerStatus.ts";

/**
 * The one line under the phone's tray (iPhone audit F57 B, decision D6). It says one thing and
 * offers what that thing needs: a long paste's choice, the hand-off brief, the files' detail.
 * Every action is a tap of his; nothing here changes engine or sends on its own.
 */
export function TrayStatusLine({
  status,
  undoPaste,
  handoffOpen,
  onAttachPaste,
  onKeepPaste,
  onUndoPaste,
  onToggleHandoff,
  onReview
}: {
  status: ComposerStatus | null;
  /** The pasted words just became a file: they can come back. Outranks the line for 8 s. */
  undoPaste: boolean;
  handoffOpen: boolean;
  onAttachPaste: () => void;
  onKeepPaste: () => void;
  onUndoPaste: () => void;
  onToggleHandoff: () => void;
  onReview?: () => void;
}) {
  if (!status && !undoPaste) return null;
  const keep = { "data-keeps-typing": true, onTouchStart: () => holdNativeKeyboard() } as const;
  if (undoPaste) {
    return (
      <div data-attachment-status="pasteUndo" className="att-status-line" data-tone="neutral">
        <span role="status" className="att-status-text">Pasted words are now a file.</span>
        <button type="button" {...keep} onClick={onUndoPaste} className="btn btn-ghost btn-sm att-status-action">
          Undo
        </button>
      </div>
    );
  }
  if (!status) return null;
  return (
    <div data-attachment-status={status.kind} className="att-status-line" data-tone={status.tone}>
      <span role="status" className="att-status-text">{status.text}</span>
      {status.kind === "longPaste" && (
        <>
          <button type="button" data-attach-paste {...keep} onClick={onAttachPaste} className="btn btn-ghost btn-sm att-status-action">
            Attach as file
          </button>
          <button type="button" {...keep} onClick={onKeepPaste} className="btn btn-ghost btn-sm att-status-action !text-fg-2">
            Keep as text
          </button>
        </>
      )}
      {status.kind === "handoff" && (
        <button type="button" {...keep} aria-expanded={handoffOpen} onClick={onToggleHandoff} className="btn btn-ghost btn-sm att-status-action">
          {handoffOpen ? "Hide brief" : "Brief"}
        </button>
      )}
      {(status.kind === "cost" || status.kind === "blocking") && onReview && (
        <button type="button" {...keep} onClick={onReview} className="btn btn-ghost btn-sm att-status-action">
          Review
        </button>
      )}
    </div>
  );
}
