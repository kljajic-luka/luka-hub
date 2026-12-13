import { Upload } from "lucide-react";

export interface AttachmentDropOverlayProps {
  active: boolean;
  fileCountHint?: number | null;
}

/**
 * Single non-interactive overlay covering the active thread and composer on file drag.
 * Renders nothing at rest so text dragging, clicks, and disabled-flag DOM stay completely intact.
 */
export function AttachmentDropOverlay({
  active,
  fileCountHint = null
}: AttachmentDropOverlayProps) {
  if (!active) return null;

  const heading =
    fileCountHint && fileCountHint > 1
      ? `Drop ${fileCountHint} files to attach`
      : "Drop to attach";

  return (
    <div
      data-attachment-drop-overlay
      role="status"
      aria-live="polite"
      className="att-drop-overlay"
    >
      <div className="att-drop-pill">
        <Upload aria-hidden className="h-5 w-5 shrink-0 text-accent-fg" />
        <div className="min-w-0">
          <p className="text-ui font-medium text-fg">{heading}</p>
          <p className="text-meta text-fg-2">Agent only · Press Esc to cancel</p>
        </div>
      </div>
    </div>
  );
}
