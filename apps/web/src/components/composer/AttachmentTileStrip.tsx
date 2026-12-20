import { AttachmentWorkspaceDestination } from "./AttachmentWorkspaceDestination.tsx";
import * as Dialog from "@radix-ui/react-dialog";
import {
  formatPreparedAttachmentBody,
  selectedImageMode,
  selectedPages,
  type AttachmentDraftItem,
  type AttachmentImageSize,
  type AttachmentPictureMode,
  type AttachmentPreviewBlock,
  type AttachmentSendItemInput,
  type AttachmentSendPreview
} from "@luka-ai-hub/core/attachments";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  Download,
  File,
  FileArchive,
  FileCode2,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Undo2,
  X
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { fetchAttachmentContentBlob } from "../../api.ts";
import { canPickPages, documentNotes, isPreviewBlockStale } from "../../utils/attachmentPages.ts";
import { isPictureFile, PICTURE_SIZE_LABELS, pictureNotes, pictureTruth } from "../../utils/attachmentPictures.ts";
import { findPreviewBlock } from "../../utils/attachmentReview.ts";
import {
  RECEIPT_TEXT_PREVIEW_BYTES,
  previewDeliveryLabel,
  receiptPreviewKind
} from "../../utils/attachmentSend.ts";
import {
  fileTypeLabel,
  formatTileBytes,
  tileAriaLabel,
  tilePreparationLabel,
  tileProgressFraction,
  tileStatusLabel,
  traySummary,
  type AttachmentStripState,
  type AttachmentTileView
} from "../../utils/attachmentTileStrip.ts";
import { formatTokensShort } from "../../utils/cacheState.ts";
import { useNativeSheet } from "../../hooks/useNativeSheet.ts";
import { holdNativeKeyboard } from "../../utils/nativeComposer.ts";
import type { ScreenshotChip } from "../../utils/screenshotChips.ts";
import { SheetGrabber } from "../SheetGrabber.tsx";
import { OriginalPicture, PictureThumb, PreparedPicture } from "./AttachmentPicture.tsx";
import { DocumentPagePicker } from "./DocumentPagePicker.tsx";

export interface AttachmentTileStripProps {
  state: AttachmentStripState;
  placement?: "card" | "dock";
  preview?: AttachmentSendPreview | null;
  previewLoading?: boolean;
  scope?: { workspaceId: string; threadId?: string | null } | null;
  engineLabel?: string;
  workspaceApproval?: (item: AttachmentDraftItem) => AttachmentSendItemInput["workspaceCopy"];
  onWorkspacePath?: (id: string, path: string | null) => void;
  onWorkspaceApprove?: (item: AttachmentDraftItem, approval: NonNullable<AttachmentSendItemInput["workspaceCopy"]>) => void;
  onRemove: (clientItemId: string) => void;
  onUndo: () => void;
  onDismissUndo: () => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onMoveDelta: (clientItemId: string, delta: -1 | 1) => void;
  onCancel: (clientItemId: string) => void;
  onRetry: (clientItemId: string) => void;
  onOpenViewer: (clientItemId: string) => void;
  onCloseViewer: () => void;
  /** The pages of a document he wants to send. Null: all of them. */
  onSelectPages: (clientItemId: string, pages: number[] | null) => void;
  onSelectSize: (clientItemId: string, size: AttachmentImageSize) => void;
  onSelectMode?: (clientItemId: string, mode: AttachmentPictureMode) => void;
  onApprovePictureSecret?: (approvalKey: string) => void;
  onRevokePictureSecret?: (approvalKey: string) => void;
  /** Shortcuts for a screenshot of an error. A tap only writes words into the box. */
  chips?: readonly ScreenshotChip[];
  onChip?: (chip: ScreenshotChip) => void;
  /** The phone tray's one status line (F57 B, decision D6), under the tiles. */
  statusLine?: ReactNode;
  /** Optional one-tap engine switch when the current engine cannot take files (F62). */
  onSwitchEngine?: () => void;
  switchEngineLabel?: string;
}

const KEEPS_TYPING = { "data-keeps-typing": true } as const;
const RING_RADIUS = 14;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

interface DragSession {
  clientItemId: string;
  fromIndex: number;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  mode: "pending_touch" | "dragging" | "swiping" | "ignored";
  timerId: number | null;
}

function TileKindIcon({ mimeType, filename }: { mimeType: string; filename: string }) {
  const lowerMime = mimeType.toLowerCase();
  const lowerName = filename.toLowerCase();
  if (lowerMime.startsWith("image/")) {
    return <ImageIcon aria-hidden className="h-4 w-4 text-fg-3" />;
  }
  if (/\.(pdf|docx?)$/.test(lowerName) || lowerMime === "application/pdf" || lowerMime.startsWith("text/plain")) {
    return <FileText aria-hidden className="h-4 w-4 text-fg-3" />;
  }
  if (
    lowerMime.includes("zip") ||
    lowerMime.includes("tar") ||
    lowerMime.includes("gzip") ||
    /\.(zip|tar|gz|tgz|7z|rar)$/i.test(lowerName)
  ) {
    return <FileArchive aria-hidden className="h-4 w-4 text-fg-3" />;
  }
  if (
    /\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|swift|java|c|cc|cpp|h|sh|json|yaml|yml|toml|md|css|html)$/i.test(
      lowerName
    )
  ) {
    return <FileCode2 aria-hidden className="h-4 w-4 text-fg-3" />;
  }
  return <File aria-hidden className="h-4 w-4 text-fg-3" />;
}

function TileStatusIcon({ state }: { state: AttachmentTileView["item"]["state"] }) {
  if (state === "quarantined") {
    return <AlertTriangle aria-hidden className="h-3 w-3 shrink-0 text-attention" />;
  }
  if (state === "blocked" || state === "error" || state === "needs_reselect") {
    return <ShieldAlert aria-hidden className="h-3 w-3 shrink-0 text-danger-fg" />;
  }
  if (state === "redacted") {
    return <CheckCircle2 aria-hidden className="h-3 w-3 shrink-0 text-success-fg" />;
  }
  return null;
}

function statusToneClass(state: AttachmentTileView["item"]["state"]): string {
  switch (state) {
    case "quarantined":
      return "text-attention";
    case "blocked":
    case "error":
    case "needs_reselect":
      return "text-danger-fg";
    case "uploading":
      return "text-accent-fg";
    case "redacted":
      return "text-success-fg";
    default:
      return "text-fg-3";
  }
}

/** The tray in one row: a few thumbnails, how many files, and the way to the ordered list. */
function TraySummaryRow({ tiles, scope, buttonRef, onOpen }: {
  tiles: readonly AttachmentTileView[];
  scope: { workspaceId: string; threadId?: string | null } | null;
  buttonRef: { current: HTMLButtonElement | null };
  onOpen: () => void;
}) {
  const summary = traySummary(tiles);
  return (
    <button
      ref={buttonRef}
      type="button"
      data-tray-summary
      data-tray-count={summary.count}
      {...KEEPS_TYPING}
      aria-label={summary.ariaLabel}
      onClick={onOpen}
      className="att-summary"
    >
      <span className="att-summary-thumbs" aria-hidden>
        {summary.thumbs.map((tile) => (
          <span key={tile.item.clientItemId} className="att-summary-thumb">
            <PictureThumb
              localUrl={tile.previewUrl}
              attachmentId={
                isPictureFile(tile.item.mimeType) && (tile.item.state === "ready" || tile.item.state === "redacted")
                  ? tile.item.attachmentId
                  : null
              }
              scope={scope}
            >
              <TileKindIcon mimeType={tile.item.mimeType} filename={tile.item.filename} />
            </PictureThumb>
          </span>
        ))}
        {summary.more > 0 && <span className="att-summary-more">+{summary.more}</span>}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-meta font-medium text-fg">{summary.countLabel}</span>
        <span className={`block truncate text-caption ${summary.attention ? "text-danger-fg" : "text-fg-3"}`}>{summary.detail}</span>
      </span>
      <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-fg-3" />
    </button>
  );
}

export function AttachmentTileStrip({
  state,
  placement = "card",
  preview = null,
  previewLoading = false,
  scope = null,
  engineLabel = "Agent",
  workspaceApproval, onWorkspacePath, onWorkspaceApprove,
  onRemove,
  onUndo,
  onDismissUndo,
  onReorder,
  onMoveDelta,
  onCancel,
  onRetry,
  onOpenViewer,
  onCloseViewer,
  onSelectPages,
  onSelectSize,
  onSelectMode,
  onApprovePictureSecret,
  onRevokePictureSecret,
  chips = [],
  onChip,
  statusLine = null,
  onSwitchEngine,
  switchEngineLabel = "Claude"
}: AttachmentTileStripProps) {
  const { tiles, undo, viewerItemId, announcement } = state;
  // The phone's tray is one row (F60 B, decision D2): from two files a summary that opens the
  // ordered list, where remove and reorder are separate, full-size targets.
  const summarized = placement === "dock" && tiles.length >= 2;
  const [listOpen, setListOpen] = useState(false);
  const summaryRef = useRef<HTMLButtonElement | null>(null);
  const lastViewerIdRef = useRef<string | null>(null);
  const showList = !summarized || listOpen;
  useEffect(() => {
    if (!summarized && listOpen) setListOpen(false);
  }, [summarized, listOpen]);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef(new Map<string, HTMLButtonElement>());
  const dragRef = useRef<DragSession | null>(null);
  const suppressNextClickIdRef = useRef<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [viewerTab, setViewerTab] = useState<"agent" | "original">("agent");
  const [showPayload, setShowPayload] = useState(false);
  const [orderNotice, setOrderNotice] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (dragRef.current?.timerId !== null && dragRef.current?.timerId !== undefined) {
        window.clearTimeout(dragRef.current.timerId);
      }
      dragRef.current = null;
    };
  }, []);

  const viewerIndex = viewerItemId
    ? tiles.findIndex((t) => t.item.clientItemId === viewerItemId)
    : -1;
  const viewerTile = viewerIndex >= 0 ? (tiles[viewerIndex] ?? null) : null;
  const viewerIsReadable = viewerTile?.item.state === "ready" || viewerTile?.item.state === "redacted";
  const viewerHasAgentView = Boolean(viewerTile?.item.attachmentId && viewerIsReadable && (preview !== null || previewLoading));
  const viewerBlock: AttachmentPreviewBlock | null = viewerTile
    ? findPreviewBlock(preview, viewerTile.item.attachmentId)
    : null;

  const viewerPageCount = viewerBlock?.document?.pageCount ?? null;
  const pickingPages =
    viewerHasAgentView && viewerTab === "agent" && Boolean(preview?.supported) && viewerPageCount !== null && canPickPages(viewerBlock);
  const viewerStale = isPreviewBlockStale(viewerBlock, viewerTile?.item.selection);
  const viewerSheetRoot = useNativeSheet(Boolean(viewerTile), onCloseViewer, {
    id: "attachment-viewer",
    detent: "large",
    fixed: true
  });

  useEffect(() => {
    if (!viewerItemId) {
      setShowPayload(false);
      setOrderNotice(null);
      return;
    }
    lastViewerIdRef.current = viewerItemId;
    setShowPayload(false);
    setOrderNotice(null);
    setViewerTab(viewerHasAgentView ? "agent" : "original");
  }, [viewerItemId, viewerHasAgentView]);

  if (tiles.length === 0 && !undo && !statusLine) {
    return null;
  }

  const keepFocus = (e: { preventDefault: () => void }) => {
    if (placement === "card") e.preventDefault();
  };

  const clearDrag = () => {
    if (dragRef.current?.timerId !== null && dragRef.current?.timerId !== undefined) {
      window.clearTimeout(dragRef.current.timerId);
    }
    dragRef.current = null;
    setDraggingId(null);
    setDropIndex(null);
  };

  const computeDropIndex = (clientX: number, fallback: number): number => {
    const strip = stripRef.current;
    if (!strip) return fallback;
    const nodes = Array.from(strip.querySelectorAll<HTMLElement>("[data-attachment-tile]"));
    if (nodes.length === 0) return fallback;
    let bestIndex = fallback;
    let bestDist = Infinity;
    nodes.forEach((node, idx) => {
      const rect = node.getBoundingClientRect();
      const midX = rect.left + rect.width / 2;
      const dist = Math.abs(clientX - midX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = idx;
      }
    });
    return bestIndex;
  };

  const handleTilePointerDown = (
    e: PointerEvent<HTMLDivElement>,
    clientItemId: string,
    index: number
  ) => {
    if (tiles.length <= 1 && e.pointerType !== "touch") return;
    const target = e.target as Element | null;
    if (target?.closest("[data-tile-control]")) return;
    clearDrag();

    if (e.pointerType === "touch") {
      const tileEl = e.currentTarget;
      const pointerId = e.pointerId;
      const timerId =
        tiles.length > 1
          ? window.setTimeout(() => {
              const cur = dragRef.current;
              if (cur && cur.pointerId === pointerId && cur.mode === "pending_touch") {
                cur.mode = "dragging";
                setDraggingId(clientItemId);
                setDropIndex(index);
                try {
                  tileEl.setPointerCapture(pointerId);
                } catch {
                  // Ignore pointer capture failures in synthetic environments.
                }
              }
            }, 250)
          : null;
      dragRef.current = {
        clientItemId,
        fromIndex: index,
        pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        mode: "pending_touch",
        timerId
      };
      return;
    }

    if (e.button !== 0) return;
    dragRef.current = {
      clientItemId,
      fromIndex: index,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      mode: "pending_touch",
      timerId: null
    };
  };

  const handleTilePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const cur = dragRef.current;
    if (!cur || cur.pointerId !== e.pointerId || cur.mode === "ignored") return;
    const dx = e.clientX - cur.startX;
    const dy = e.clientY - cur.startY;

    if (cur.mode === "pending_touch") {
      if (cur.pointerType === "touch") {
        // Touch upward swipe removes the tile cleanly; horizontal or downward scroll yields immediately.
        if (dy < -12 && Math.abs(dy) > Math.abs(dx) * 1.25) {
          if (cur.timerId !== null) window.clearTimeout(cur.timerId);
          cur.timerId = null;
          cur.mode = "swiping";
          return;
        }
        if (Math.abs(dx) > 10 || dy > 10) {
          if (cur.timerId !== null) window.clearTimeout(cur.timerId);
          cur.timerId = null;
          cur.mode = "ignored";
        }
        return;
      }

      if (Math.abs(dx) > 8 && Math.abs(dx) >= Math.abs(dy) && tiles.length > 1) {
        cur.mode = "dragging";
        setDraggingId(cur.clientItemId);
        setDropIndex(computeDropIndex(e.clientX, cur.fromIndex));
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture failures in synthetic environments.
        }
      } else if (Math.abs(dy) > 14) {
        cur.mode = "ignored";
      }
      return;
    }

    if (cur.mode === "dragging") {
      setDropIndex(computeDropIndex(e.clientX, cur.fromIndex));
    }
  };

  const handleTilePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const cur = dragRef.current;
    if (!cur || cur.pointerId !== e.pointerId) return;
    const dy = e.clientY - cur.startY;
    const dx = e.clientX - cur.startX;

    if (cur.mode === "swiping" && dy < -48 && Math.abs(dx) < 32) {
      suppressNextClickIdRef.current = cur.clientItemId;
      clearDrag();
      onRemove(cur.clientItemId);
      return;
    }

    if (cur.mode === "dragging") {
      const targetIndex = computeDropIndex(e.clientX, cur.fromIndex);
      suppressNextClickIdRef.current = cur.clientItemId;
      const fromIndex = cur.fromIndex;
      clearDrag();
      if (targetIndex !== fromIndex) {
        onReorder(fromIndex, targetIndex);
      }
      return;
    }

    clearDrag();
  };

  const handleTileKeyDown = (
    e: KeyboardEvent<HTMLButtonElement>,
    clientItemId: string,
    index: number
  ) => {
    if ((e.altKey || e.shiftKey) && e.key === "ArrowLeft") {
      e.preventDefault();
      if (index > 0) onMoveDelta(clientItemId, -1);
      return;
    }
    if ((e.altKey || e.shiftKey) && e.key === "ArrowRight") {
      e.preventDefault();
      if (index < tiles.length - 1) onMoveDelta(clientItemId, 1);
      return;
    }
    if (!e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      if (e.key === "ArrowLeft" && index > 0) {
        e.preventDefault();
        const prev = tiles[index - 1];
        if (prev) triggerRefs.current.get(prev.item.clientItemId)?.focus();
        return;
      }
      if (e.key === "ArrowRight" && index < tiles.length - 1) {
        e.preventDefault();
        const next = tiles[index + 1];
        if (next) triggerRefs.current.get(next.item.clientItemId)?.focus();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        onRemove(clientItemId);
      }
    }
  };

  return (
    <div
      data-attachment-strip
      data-placement={placement}
      role="region"
      aria-label="Attached files"
      className="att-strip-wrap"
      onTouchStart={
        placement === "dock"
          ? (e) => {
              if ((e.target as Element | null)?.closest("[data-keeps-typing]")) {
                holdNativeKeyboard();
              }
            }
          : undefined
      }
    >
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>

      {summarized && !listOpen && (
        <TraySummaryRow
          tiles={tiles}
          scope={scope}
          buttonRef={summaryRef}
          onOpen={() => {
            setListOpen(true);
            window.requestAnimationFrame(() => {
              const first = tiles[0];
              if (first) triggerRefs.current.get(first.item.clientItemId)?.focus({ preventScroll: true });
            });
          }}
        />
      )}

      {summarized && listOpen && (
        <div className="att-list-head">
          <span className="text-meta font-medium text-fg" data-tray-count>
            {traySummary(tiles).countLabel}, in this order
          </span>
          <button
            type="button"
            data-tray-done
            {...KEEPS_TYPING}
            onMouseDown={keepFocus}
            onClick={() => {
              setListOpen(false);
              window.requestAnimationFrame(() => summaryRef.current?.focus({ preventScroll: true }));
            }}
            className="btn btn-ghost btn-sm att-list-done text-accent-fg"
          >
            Done
          </button>
        </div>
      )}

      {tiles.length > 0 && showList && (
        <div
          ref={stripRef}
          className="att-strip thin-scroll"
          role="list"
          data-list={summarized ? "" : undefined}
          onKeyDown={summarized ? (e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setListOpen(false);
              window.requestAnimationFrame(() => summaryRef.current?.focus({ preventScroll: true }));
            }
          } : undefined}
        >
          {tiles.map((tile, index) => {
            const { item } = tile;
            const fraction = tileProgressFraction(item);
            const showRing = item.state === "uploading" || item.state === "paused";
            const prepLabel = tilePreparationLabel(tile);
            const tileBlock = findPreviewBlock(preview, item.attachmentId);
            const baseStatus = tileStatusLabel(tile);
            const delivery =
              tileBlock && (item.state === "ready" || item.state === "redacted") ? previewDeliveryLabel(tileBlock) : undefined;
            const statusText = delivery ? `${baseStatus} · ${delivery}` : baseStatus;
            const isDragging = draggingId === item.clientItemId;
            const isDropTarget = dropIndex === index && draggingId !== null && !isDragging;
            const showRetry =
              item.state === "error" || item.state === "paused" || item.state === "needs_reselect";
            const showCancel = item.state === "uploading";

            return (
              <div
                key={item.clientItemId}
                role="listitem"
                data-attachment-tile={item.clientItemId}
                data-tile-index={index}
                data-tile-state={item.state}
                data-tile-entered={tile.hasEntered ? "true" : "false"}
                data-dragging={isDragging ? "true" : undefined}
                data-drop-target={isDropTarget ? "true" : undefined}
                className={`att-tile${tile.hasEntered ? "" : " att-tile-enter"}`}
                // The phone's list scrolls up and down: a swipe there is a scroll, never a removal,
                // and order changes only with its buttons or the keyboard.
                onPointerDown={summarized ? undefined : (e) => handleTilePointerDown(e, item.clientItemId, index)}
                onPointerMove={summarized ? undefined : handleTilePointerMove}
                onPointerUp={summarized ? undefined : handleTilePointerUp}
                onPointerCancel={summarized ? undefined : clearDrag}
              >
                <button
                  ref={(node) => {
                    if (node) triggerRefs.current.set(item.clientItemId, node);
                    else triggerRefs.current.delete(item.clientItemId);
                  }}
                  type="button"
                  data-tile-trigger
                  {...KEEPS_TYPING}
                  aria-label={tileAriaLabel(tile, index, tiles.length, delivery)}
                  onMouseDown={keepFocus}
                  onKeyDown={(e) => handleTileKeyDown(e, item.clientItemId, index)}
                  onClick={() => {
                    if (suppressNextClickIdRef.current === item.clientItemId) {
                      suppressNextClickIdRef.current = null;
                      return;
                    }
                    onOpenViewer(item.clientItemId);
                  }}
                  className="att-tile-trigger"
                >
                  <span className="att-thumb">
                    <PictureThumb
                      localUrl={tile.previewUrl}
                      attachmentId={
                        isPictureFile(item.mimeType) && (item.state === "ready" || item.state === "redacted") ? item.attachmentId : null
                      }
                      scope={scope}
                    >
                      <TileKindIcon mimeType={item.mimeType} filename={item.filename} />
                    </PictureThumb>
                    {showRing && (
                      <span
                        data-progress-ring
                        aria-hidden
                        className="att-ring-badge"
                      >
                        <svg viewBox="0 0 36 36" className="h-7 w-7 -rotate-90">
                          <circle
                            cx="18"
                            cy="18"
                            r={RING_RADIUS}
                            fill="none"
                            strokeWidth="3"
                            className="att-ring-track"
                          />
                          <circle
                            cx="18"
                            cy="18"
                            r={RING_RADIUS}
                            fill="none"
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeDasharray={RING_CIRCUMFERENCE}
                            strokeDashoffset={RING_CIRCUMFERENCE * (1 - fraction)}
                            className="att-ring-fill"
                          />
                        </svg>
                      </span>
                    )}
                  </span>

                  <span className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-meta font-medium text-fg">
                      {item.filename}
                    </span>
                    <span
                      data-tile-status
                      className={`mt-0.5 flex items-center gap-1 truncate text-caption ${statusToneClass(item.state)}`}
                    >
                      <TileStatusIcon state={item.state} />
                      <span className="truncate">{statusText}</span>
                    </span>
                    {prepLabel && (
                      <span
                        data-tile-prep
                        className="block truncate text-caption text-fg-2"
                      >
                        {prepLabel}
                      </span>
                    )}
                    {item.destination === "workspace_copy" && (
                      <span
                        data-tile-dest
                        className="mt-0.5 flex items-center gap-1 truncate text-caption text-accent-fg"
                      >
                        <FolderPlus aria-hidden className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {item.workspaceRelPath ? item.workspaceRelPath : "Also add to workspace"}
                        </span>
                      </span>
                    )}
                  </span>
                </button>

                <div className="att-tile-controls" data-tile-control>
                  {showCancel && (
                    <button
                      type="button"
                      {...KEEPS_TYPING}
                      aria-label={`Cancel upload for ${item.filename}`}
                      title="Cancel upload"
                      onMouseDown={keepFocus}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCancel(item.clientItemId);
                      }}
                      className={summarized ? "btn btn-ghost btn-sm att-list-target !w-auto !px-2 !text-caption" : "btn btn-ghost btn-sm hit-44 !h-7 !px-1.5 !text-caption"}
                    >
                      Cancel
                    </button>
                  )}
                  {showRetry && (
                    <button
                      type="button"
                      {...KEEPS_TYPING}
                      aria-label={`Retry ${item.filename}`}
                      title="Retry"
                      onMouseDown={keepFocus}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRetry(item.clientItemId);
                      }}
                      className={summarized ? "btn-icon att-list-target text-accent-fg" : "btn-icon btn-icon-sm hit-44 !h-7 !w-7 text-accent-fg"}
                    >
                      <RotateCcw aria-hidden className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {tiles.length > 1 && (
                    <div className="att-reorder-actions">
                      <button
                        type="button"
                        {...KEEPS_TYPING}
                        disabled={index === 0}
                        aria-label={`Move ${item.filename} earlier`}
                        title="Move earlier (Alt+Left)"
                        onMouseDown={keepFocus}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveDelta(item.clientItemId, -1);
                        }}
                        className={summarized ? "btn-icon att-list-target" : "btn-icon btn-icon-sm hit-44 !h-6 !w-6"}
                      >
                        {summarized ? <ArrowUp aria-hidden className="h-4 w-4" /> : <ArrowLeft aria-hidden className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        {...KEEPS_TYPING}
                        disabled={index === tiles.length - 1}
                        aria-label={`Move ${item.filename} later`}
                        title="Move later (Alt+Right)"
                        onMouseDown={keepFocus}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveDelta(item.clientItemId, 1);
                        }}
                        className={summarized ? "btn-icon att-list-target" : "btn-icon btn-icon-sm hit-44 !h-6 !w-6"}
                      >
                        {summarized ? <ArrowDown aria-hidden className="h-4 w-4" /> : <ArrowRight aria-hidden className="h-3 w-3" />}
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    {...KEEPS_TYPING}
                    aria-label={`Remove ${item.filename}`}
                    title={`Remove ${item.filename}`}
                    onMouseDown={keepFocus}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(item.clientItemId);
                    }}
                    className={summarized ? "btn-icon att-list-target" : "btn-icon btn-icon-sm hit-44 !h-7 !w-7"}
                  >
                    <X aria-hidden className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {chips.length > 0 && onChip && showList && (
        <div data-screenshot-chips role="group" aria-label="Words for this screenshot" className="att-chips">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              data-screenshot-chip={chip.id}
              {...KEEPS_TYPING}
              title={`Writes: ${chip.words}`}
              onMouseDown={keepFocus}
              onClick={() => onChip(chip)}
              className="att-chip press hit-44"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {undo && (
        <div
          data-attachment-undo
          role="status"
          className="att-undo-bar"
        >
          <span className="min-w-0 flex-1 truncate text-meta text-fg-2">
            Removed <span className="font-medium text-fg">{undo.tile.item.filename}</span>
          </span>
          <button
            type="button"
            data-attachment-undo-btn
            {...KEEPS_TYPING}
            onMouseDown={keepFocus}
            onClick={onUndo}
            className="btn btn-ghost btn-sm hit-44 !h-7 shrink-0 !px-2 text-accent-fg"
          >
            <Undo2 aria-hidden className="h-3.5 w-3.5" />
            Undo
          </button>
          <button
            type="button"
            {...KEEPS_TYPING}
            aria-label="Dismiss undo"
            onMouseDown={keepFocus}
            onClick={onDismissUndo}
            className="btn-icon btn-icon-sm hit-44 !h-7 !w-7 shrink-0"
          >
            <X aria-hidden className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* One line, in the tray: the Undo above already says the most recent thing. */}
      {!(placement === "dock" && undo) && statusLine}

      <Dialog.Root
        open={Boolean(viewerTile)}
        modal={!viewerSheetRoot}
        onOpenChange={(open) => {
          if (!open) onCloseViewer();
        }}
      >
        <Dialog.Portal container={viewerSheetRoot ?? undefined}>
          {!viewerSheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />}
          <Dialog.Content
            data-attachment-viewer
            aria-describedby={undefined}
            onInteractOutside={viewerSheetRoot ? (e) => e.preventDefault() : undefined}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              const id = lastViewerIdRef.current;
              const target = id ? (triggerRefs.current.get(id) ?? summaryRef.current) : summaryRef.current;
              target?.focus({ preventScroll: true });
            }}
            className={
              viewerSheetRoot
                ? "native-sheet-content native-sheet-overlay att-viewer-sheet"
                : "anim-dialog att-viewer-sheet att-viewer-web"
            }
          >
            {!viewerSheetRoot && <SheetGrabber className="sm:hidden" />}
            {viewerTile && (
              <AttachmentViewerBody
                viewerTile={viewerTile}
                viewerIndex={viewerIndex}
                tileCount={tiles.length}
                viewerHasAgentView={viewerHasAgentView}
                viewerBlock={viewerBlock}
                viewerPageCount={viewerPageCount}
                viewerStale={viewerStale}
                viewerTab={viewerTab}
                setViewerTab={setViewerTab}
                showPayload={showPayload}
                setShowPayload={setShowPayload}
                orderNotice={orderNotice}
                pickingPages={pickingPages}
                preview={preview}
                previewLoading={previewLoading}
                scope={scope}
                engineLabel={engineLabel}
                switchEngineLabel={switchEngineLabel}
                onSwitchEngine={onSwitchEngine}
                workspaceApproval={workspaceApproval}
                onWorkspacePath={onWorkspacePath}
                onWorkspaceApprove={onWorkspaceApprove}
                onSelectPages={onSelectPages}
                onSelectSize={onSelectSize}
                onSelectMode={onSelectMode}
                onApprovePictureSecret={onApprovePictureSecret}
                onRevokePictureSecret={onRevokePictureSecret}
                onMoveDelta={(id, delta) => {
                  onMoveDelta(id, delta);
                  const nextPos = Math.max(1, Math.min(tiles.length, viewerIndex + 1 + delta));
                  setOrderNotice(`Moved to ${nextPos} of ${tiles.length}`);
                }}
                onCancel={onCancel}
                onRetry={onRetry}
                onRemove={onRemove}
                onCloseViewer={onCloseViewer}
              />
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

export interface AttachmentViewerBodyProps
  extends Pick<
    AttachmentTileStripProps,
    | "preview"
    | "previewLoading"
    | "switchEngineLabel"
    | "onSwitchEngine"
    | "workspaceApproval"
    | "onWorkspacePath"
    | "onWorkspaceApprove"
    | "onSelectPages"
    | "onSelectSize"
    | "onSelectMode"
    | "onApprovePictureSecret"
    | "onRevokePictureSecret"
    | "onMoveDelta"
    | "onCancel"
    | "onRetry"
    | "onRemove"
    | "onCloseViewer"
  > {
  scope: { workspaceId: string; threadId?: string | null } | null;
  engineLabel: string;
  viewerTile: AttachmentTileView;
  viewerIndex: number;
  tileCount: number;
  viewerHasAgentView: boolean;
  viewerBlock: AttachmentPreviewBlock | null;
  viewerPageCount: number | null;
  viewerStale: boolean;
  viewerTab: "agent" | "original";
  setViewerTab: (tab: "agent" | "original") => void;
  showPayload: boolean;
  setShowPayload: (show: boolean | ((prev: boolean) => boolean)) => void;
  orderNotice: string | null;
  pickingPages: boolean;
}

function PictureSecretHold({
  block,
  engineLabel,
  clientItemId,
  className = "att-secret-hold",
  onCloseViewer,
  onApprovePictureSecret,
  onRevokePictureSecret,
  onRemove
}: {
  block: AttachmentPreviewBlock;
  engineLabel: string;
  clientItemId: string;
  className?: string;
  onCloseViewer: () => void;
  onApprovePictureSecret?: (approvalKey: string) => void;
  onRevokePictureSecret?: (approvalKey: string) => void;
  onRemove: (clientItemId: string) => void;
}) {
  if (!block.image?.secretHeld || !block.image.secretApprovalKey) return null;
  const approvalKey = block.image.secretApprovalKey;
  return (
    <div data-picture-secret-hold className={className} role="region" aria-label="Secret check in picture">
      {block.image.secretApproved ? (
        <>
          <p className="text-meta text-fg">
            Unmasked picture approved for {engineLabel}.
          </p>
          {onRevokePictureSecret && (
            <div className="att-secret-hold-actions">
              <button
                type="button"
                data-revoke-picture-secret
                onClick={() => onRevokePictureSecret(approvalKey)}
                className="att-page"
              >
                Hold picture back
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="text-meta font-medium text-fg">
            The hub hid secret-like text, so the picture itself is held back.
          </p>
          <div className="att-secret-hold-actions">
            <button
              type="button"
              data-keep-picture-text-only
              onClick={onCloseViewer}
              className="att-page"
            >
              Send text only
            </button>
            {onApprovePictureSecret && (
              <button
                type="button"
                data-approve-picture-secret
                onClick={() => onApprovePictureSecret(approvalKey)}
                className="att-page"
              >
                Send picture anyway
              </button>
            )}
            <button
              type="button"
              data-remove-secret-picture
              onClick={() => onRemove(clientItemId)}
              className="att-page"
            >
              Remove
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Plain-summary-first attachment preview (ADR 0064 §§5 & 9 addendum, F58 A, F59 A, F63).
 * Header/close, tabs and page chips stay fixed above the scrollable body so tapping a page
 * never shifts the remaining chips; the exact prepared payload is one tap away.
 */
export function AttachmentViewerBody({
  viewerTile,
  viewerIndex,
  tileCount,
  viewerHasAgentView,
  viewerBlock,
  viewerPageCount,
  viewerStale,
  viewerTab,
  setViewerTab,
  showPayload,
  setShowPayload,
  orderNotice,
  pickingPages,
  preview,
  previewLoading,
  scope,
  engineLabel,
  switchEngineLabel = "Claude",
  onSwitchEngine,
  workspaceApproval,
  onWorkspacePath,
  onWorkspaceApprove,
  onSelectPages,
  onSelectSize,
  onSelectMode,
  onApprovePictureSecret,
  onRevokePictureSecret,
  onMoveDelta,
  onCancel,
  onRetry,
  onRemove,
  onCloseViewer
}: AttachmentViewerBodyProps) {
  const viewerIsReadable = viewerTile.item.state === "ready" || viewerTile.item.state === "redacted";
  const destinationText =
    viewerTile.item.destination === "workspace_copy"
      ? `Also add to workspace${viewerTile.item.workspaceRelPath ? ` (${viewerTile.item.workspaceRelPath})` : ""}`
      : "Agent only";
  const omittedPages = viewerBlock?.document?.omittedPages;
  const payloadId = `att-payload-${viewerTile.item.clientItemId}`;
  const tokenText = viewerBlock
    ? viewerStale
      ? "Updating…"
      : viewerBlock.image?.reading
        ? "Not counted yet"
        : viewerBlock.imageDelivery === "native" && viewerBlock.image?.imageTokensUnknown
          ? viewerBlock.estimatedTokens > 0
            ? `~${formatTokensShort(viewerBlock.estimatedTokens)} text tokens · picture cost unknown`
            : "Picture cost unknown"
          : viewerBlock.estimatedTokens > 0
            ? `~${formatTokensShort(viewerBlock.estimatedTokens)} tokens (est.)`
            : "Name, type and size only"
    : null;

  return (
    <>
      <div className="att-viewer-head">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <TileKindIcon mimeType={viewerTile.item.mimeType} filename={viewerTile.item.filename} />
          <div className="min-w-0 flex-1">
            <Dialog.Title className="truncate text-title font-semibold tracking-[-0.01em] text-fg">
              {viewerTile.item.filename}
            </Dialog.Title>
            <p className="truncate text-caption text-fg-3">
              {fileTypeLabel(viewerTile.item.mimeType, viewerTile.item.filename)} ·{" "}
              {formatTileBytes(viewerTile.item.sizeBytes)}
              {viewerPageCount ? ` · ${viewerPageCount} page${viewerPageCount === 1 ? "" : "s"}` : ""}
              {tileCount > 1 ? ` · ${viewerIndex + 1} of ${tileCount}` : ""}
              {tileStatusLabel(viewerTile) !== formatTileBytes(viewerTile.item.sizeBytes)
                ? ` · ${tileStatusLabel(viewerTile)}`
                : ""}
              {tilePreparationLabel(viewerTile) ? ` · ${tilePreparationLabel(viewerTile)}` : ""}
            </p>
          </div>
        </div>
        <Dialog.Close asChild>
          <button
            type="button"
            aria-label="Close attachment preview"
            className="btn-icon btn-icon-sm hit-44 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </Dialog.Close>
      </div>

      {(viewerHasAgentView || pickingPages) && (
        <div className="att-viewer-top">
          {viewerHasAgentView && (
            <div
              role="tablist"
              aria-label="Attachment inspection views"
              className="att-viewer-tabs"
            >
              <button
                type="button"
                role="tab"
                data-viewer-tab="agent"
                aria-selected={viewerTab === "agent"}
                onClick={() => setViewerTab("agent")}
                className="att-viewer-tab hit-44"
              >
                What {engineLabel} sees
              </button>
              <button
                type="button"
                role="tab"
                data-viewer-tab="original"
                aria-selected={viewerTab === "original"}
                onClick={() => setViewerTab("original")}
                className="att-viewer-tab hit-44"
              >
                Original
              </button>
            </div>
          )}

          {pickingPages && viewerPageCount !== null && (
            <DocumentPagePicker
              key={viewerTile.item.clientItemId}
              pageCount={viewerPageCount}
              picked={selectedPages(viewerTile.item.selection)}
              emptyPages={viewerBlock?.document?.emptyPages}
              filename={viewerTile.item.filename}
              onPick={(pages) => onSelectPages(viewerTile.item.clientItemId, pages)}
            />
          )}
        </div>
      )}

      <div className="att-viewer-body thin-scroll">
        {viewerHasAgentView && viewerTab === "agent" ? (
          <div data-agent-sees-panel className="att-agent-sees att-summary-card">
            {previewLoading && !viewerBlock ? (
              <div className="flex min-h-[120px] items-center justify-center gap-2 text-ui text-fg-3">
                <Loader2 aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
                Checking what {engineLabel} receives…
              </div>
            ) : viewerBlock ? (
              <>
                <div data-agent-sees-summary className="att-agent-sees-meta">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-ui font-medium text-fg">
                      {previewDeliveryLabel(viewerBlock)}
                    </p>
                    <p data-agent-sees-destination className="text-caption text-fg-2">
                      Destination: {destinationText}
                    </p>
                  </div>
                  {tokenText && (
                    <span data-agent-sees-tokens role="status" className="shrink-0 text-caption text-fg-3">
                      {tokenText}
                    </span>
                  )}
                </div>

                {preview && !preview.supported ? (
                  <div data-agent-sees-unsupported className="att-agent-sees-note flex-wrap text-attention">
                    <AlertTriangle aria-hidden className="h-4 w-4 shrink-0" />
                    <span className="min-w-0 flex-1">{preview.unsupportedReason}</span>
                    {onSwitchEngine && (
                      <button
                        type="button"
                        data-viewer-switch-engine
                        onClick={onSwitchEngine}
                        className="btn btn-sm hit-44 shrink-0"
                      >
                        Switch to {switchEngineLabel}
                      </button>
                    )}
                  </div>
                ) : viewerBlock.image?.reading ? (
                  <div data-agent-sees-reading role="status" className="att-agent-sees-note text-fg-2">
                    <Loader2 aria-hidden className="h-4 w-4 shrink-0 motion-safe:animate-spin" />
                    <span>{pictureTruth(viewerBlock, engineLabel)}</span>
                  </div>
                ) : viewerBlock.deliveryMode === "inline_text" || viewerBlock.imageDelivery === "native" ? (
                  <>
                    {omittedPages && (
                      <div data-agent-sees-omitted className="att-agent-sees-note text-attention">
                        <AlertTriangle aria-hidden className="h-4 w-4 shrink-0" />
                        <span>
                          {/[,-]/.test(omittedPages) ? "Pages" : "Page"} {omittedPages} left out.
                        </span>
                      </div>
                    )}
                    {viewerBlock.image && (
                      <div data-agent-sees-truth className="att-agent-sees-note text-fg">
                        <span>{pictureTruth(viewerBlock, engineLabel)}</span>
                      </div>
                    )}
                    <PictureSecretHold
                      block={viewerBlock}
                      engineLabel={engineLabel}
                      clientItemId={viewerTile.item.clientItemId}
                      onCloseViewer={onCloseViewer}
                      onApprovePictureSecret={onApprovePictureSecret}
                      onRevokePictureSecret={onRevokePictureSecret}
                      onRemove={onRemove}
                    />
                    {[...documentNotes(viewerBlock), ...pictureNotes(viewerBlock, engineLabel)].map((note) => (
                      <div
                        key={note.text}
                        data-agent-sees-note={note.tone}
                        className={`att-agent-sees-note ${note.tone === "attention" ? "text-attention" : "text-fg-2"}`}
                      >
                        {note.tone === "attention" && <AlertTriangle aria-hidden className="h-4 w-4 shrink-0" />}
                        <span>{note.text}</span>
                      </div>
                    ))}
                    {viewerBlock.truncated && !viewerBlock.document && !viewerBlock.image && (
                      <div data-agent-sees-truncated className="att-agent-sees-note text-attention">
                        <AlertTriangle aria-hidden className="h-4 w-4 shrink-0" />
                        <span>
                          First part will be sent: {formatTileBytes(viewerBlock.includedBytes ?? 0)} of{" "}
                          {formatTileBytes(viewerBlock.sizeBytes)}. The rest is left out.
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      data-toggle-exact-payload
                      aria-expanded={showPayload}
                      aria-controls={payloadId}
                      onClick={() => setShowPayload((prev) => !prev)}
                      className="att-payload-toggle hit-44"
                    >
                      <span>{showPayload ? "Hide exact payload" : "Show exact payload"}</span>
                      <ChevronDown
                        aria-hidden
                        className={`h-4 w-4 shrink-0 text-fg-3 transition-transform ${showPayload ? "rotate-180" : ""}`}
                      />
                    </button>
                    {showPayload && (
                      <pre
                        id={payloadId}
                        data-agent-sees-payload
                        tabIndex={0}
                        aria-busy={viewerStale || undefined}
                        aria-label={`What ${engineLabel} receives for ${viewerTile.item.filename}`}
                        className="sent-att-text att-agent-sees-pre"
                      >
                        {formatPreparedAttachmentBody(viewerBlock)}
                      </pre>
                    )}
                  </>
                ) : (
                  <div data-agent-sees-metadata-only className="att-agent-sees-metadata">
                    <p className="text-ui font-medium text-fg">Will send the name only</p>
                    <PictureSecretHold
                      block={viewerBlock}
                      engineLabel={engineLabel}
                      clientItemId={viewerTile.item.clientItemId}
                      className="att-secret-hold mt-2"
                      onCloseViewer={onCloseViewer}
                      onApprovePictureSecret={onApprovePictureSecret}
                      onRevokePictureSecret={onRevokePictureSecret}
                      onRemove={onRemove}
                    />
                    <p className="mt-1 text-meta text-fg-2">
                      {viewerBlock.metadataOnlyReason ||
                        "The contents of this file were not included. Only its name, type and size are known."}
                    </p>
                    <p className="mt-2 text-caption text-fg-3">
                      {viewerBlock.filename} · {fileTypeLabel(viewerBlock.mimeType, viewerBlock.filename)} ·{" "}
                      {formatTileBytes(viewerBlock.sizeBytes)}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="flex min-h-[120px] items-center justify-center px-4 text-center text-meta text-fg-3">
                Preview is unavailable right now.
              </div>
            )}
          </div>
        ) : (
          <div
            data-original-panel
            className={`att-original ${isPictureFile(viewerTile.item.mimeType) ? "" : "max-h-[45dvh] p-3"}`}
          >
            {viewerTile.previewUrl && isPictureFile(viewerTile.item.mimeType) ? (
              <OriginalPicture
                key={viewerTile.item.clientItemId}
                url={viewerTile.previewUrl}
                attachmentId={viewerIsReadable ? viewerTile.item.attachmentId : null}
                filename={viewerTile.item.filename}
                scope={scope}
              />
            ) : viewerTile.previewUrl ? (
              <img
                src={viewerTile.previewUrl}
                alt={viewerTile.item.filename}
                decoding="async"
                className="max-h-[40dvh] w-auto rounded-lg object-contain"
              />
            ) : viewerTile.item.attachmentId && scope && viewerIsReadable ? (
              <DraftOriginalPreview
                key={viewerTile.item.attachmentId}
                attachmentId={viewerTile.item.attachmentId}
                filename={viewerTile.item.filename}
                mimeType={viewerTile.item.mimeType}
                sizeBytes={viewerTile.item.sizeBytes}
                scope={scope}
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-center text-fg-2">
                <TileKindIcon
                  mimeType={viewerTile.item.mimeType}
                  filename={viewerTile.item.filename}
                />
                <span className="text-ui font-medium text-fg">
                  {viewerTile.item.filename}
                </span>
                <span className="text-meta text-fg-3">
                  {viewerTile.item.statusNote ||
                    viewerTile.errorMessage ||
                    "Full local preview is available once prepared."}
                </span>
              </div>
            )}
          </div>
        )}

        {viewerHasAgentView && viewerTab === "agent" && preview?.supported && (viewerBlock?.image?.reading || viewerBlock?.image?.width) && (
          <PreparedPicture
            key={viewerBlock.attachmentId}
            block={viewerBlock}
            selection={viewerTile.item.selection}
            scope={scope}
            engineLabel={engineLabel}
            canToggleMode={Boolean(
              onSelectMode &&
                viewerBlock.image &&
                !viewerBlock.image.reading &&
                !viewerBlock.image.secretHeld &&
                (viewerBlock.imageDelivery === "native" ||
                  (selectedImageMode(viewerTile.item.selection) === "ocr" &&
                    viewerBlock.image.pictureOmittedReason === "You chose text only for this picture."))
            )}
            onSize={(size) => onSelectSize(viewerTile.item.clientItemId, size)}
            onSelectMode={onSelectMode ? (mode) => onSelectMode(viewerTile.item.clientItemId, mode) : undefined}
          />
        )}

        <dl className="mt-3 grid grid-cols-1 gap-2 rounded-lg bg-surface-raised p-3 text-meta sm:grid-cols-2">
          {scope && onWorkspacePath && onWorkspaceApprove &&
            (viewerTile.item.state === "ready" || viewerTile.item.state === "redacted") ? (
            <AttachmentWorkspaceDestination
              key={viewerTile.item.clientItemId}
              item={viewerTile.item}
              scope={scope}
              approval={workspaceApproval?.(viewerTile.item)}
              onPath={(path) => onWorkspacePath(viewerTile.item.clientItemId, path)}
              onApprove={(approval) => onWorkspaceApprove(viewerTile.item, approval)}
            />
          ) : (
            <div>
              <dt className="text-caption text-fg-3">Destination</dt>
              <dd className="mt-0.5 text-fg">
                {viewerTile.item.destination === "workspace_copy"
                  ? destinationText
                  : "Agent only (private hub staging)"}
              </dd>
            </div>
          )}
          {tileProgressFraction(viewerTile.item) < 1 && (
            <div>
              <dt className="text-caption text-fg-3">Acknowledged upload</dt>
              <dd className="mt-0.5 text-fg">
                {formatTileBytes(viewerTile.item.acknowledgedBytes)} of{" "}
                {formatTileBytes(viewerTile.item.sizeBytes)} (
                {Math.round(tileProgressFraction(viewerTile.item) * 100)}%)
              </dd>
            </div>
          )}
          {viewerTile.item.selection && !pickingPages && (
            <div className="sm:col-span-2">
              <dt className="text-caption text-fg-3">Selection</dt>
              <dd className="mt-0.5 text-fg">
                {[
                  viewerTile.item.selection.pageRange
                    ? `Pages ${viewerTile.item.selection.pageRange}`
                    : viewerTile.item.selection.pages?.length
                      ? `Pages ${viewerTile.item.selection.pages.join(", ")}`
                      : null,
                  viewerTile.item.selection.resizePreset
                    ? `Picture size: ${PICTURE_SIZE_LABELS[viewerTile.item.selection.resizePreset]}`
                    : null,
                  viewerTile.item.selection.mode
                    ? `Mode: ${
                        viewerTile.item.selection.mode === "vision"
                          ? "Picture only"
                          : viewerTile.item.selection.mode === "ocr"
                            ? "Text only"
                            : viewerTile.item.selection.mode === "auto"
                              ? "Picture and text"
                              : viewerTile.item.selection.mode
                      }`
                    : null
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <div className="att-viewer-foot">
        {orderNotice && (
          <p data-viewer-order-status role="status" className="w-full text-caption font-medium text-accent-fg">
            {orderNotice}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {tileCount > 1 && (
            <>
              <button
                type="button"
                disabled={viewerIndex <= 0}
                onClick={() => onMoveDelta(viewerTile.item.clientItemId, -1)}
                className="btn btn-ghost btn-sm hit-44"
              >
                <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
                Move earlier
              </button>
              <button
                type="button"
                disabled={viewerIndex >= tileCount - 1}
                onClick={() => onMoveDelta(viewerTile.item.clientItemId, 1)}
                className="btn btn-ghost btn-sm hit-44"
              >
                Move later
                <ArrowRight aria-hidden className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {viewerTile.item.state === "uploading" && (
            <button
              type="button"
              onClick={() => onCancel(viewerTile.item.clientItemId)}
              className="btn btn-ghost btn-sm hit-44"
            >
              Cancel upload
            </button>
          )}
          {(viewerTile.item.state === "error" ||
            viewerTile.item.state === "paused" ||
            viewerTile.item.state === "needs_reselect") && (
            <button
              type="button"
              onClick={() => onRetry(viewerTile.item.clientItemId)}
              className="btn btn-ghost btn-sm hit-44 text-accent-fg"
            >
              <RotateCcw aria-hidden className="h-3.5 w-3.5" />
              Retry
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => onRemove(viewerTile.item.clientItemId)}
          aria-label="Remove attachment"
          className="btn btn-danger btn-sm hit-44 shrink-0"
        >
          Remove
        </button>
      </div>
    </>
  );
}

type OriginalContent =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "idle" }
  | { phase: "ready"; url: string; text: string | null; cut: boolean };

function DraftOriginalPreview({
  attachmentId,
  filename,
  mimeType,
  sizeBytes,
  scope
}: {
  attachmentId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  scope: { workspaceId: string; threadId?: string | null };
}) {
  const lower = mimeType.toLowerCase();
  const kind = isPictureFile(mimeType)
    ? "image"
    : lower.startsWith("text/") || /^application\/(json|xml|yaml|toml)$/.test(lower)
      ? "text"
      : "binary";
  const preview = receiptPreviewKind({ kind, sizeBytes });
  const [wanted, setWanted] = useState(preview !== "none");
  const [content, setContent] = useState<OriginalContent>({ phase: wanted ? "loading" : "idle" });
  const [imageFailed, setImageFailed] = useState(false);
  const isPicture = kind === "image";

  useEffect(() => {
    if (!wanted) return;
    const ac = new AbortController();
    let url: string | null = null;
    setContent({ phase: "loading" });
    void (async () => {
      const blob = await fetchAttachmentContentBlob(attachmentId, scope, ac.signal);
      const text = preview === "text" ? await blob.slice(0, RECEIPT_TEXT_PREVIEW_BYTES).text() : null;
      if (ac.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setContent({ phase: "ready", url, text, cut: blob.size > RECEIPT_TEXT_PREVIEW_BYTES });
    })().catch((err: unknown) => {
      if (!ac.signal.aborted) {
        setContent({ phase: "error", message: err instanceof Error ? err.message : "Could not open this file" });
      }
    });
    return () => {
      ac.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [wanted, attachmentId, scope.workspaceId, scope.threadId, preview]);

  if (isPicture && (content.phase === "idle" || (content.phase === "ready" && preview === "image"))) {
    return (
      <div className="att-picture-stack">
        <OriginalPicture
          url={content.phase === "ready" ? content.url : null}
          why={preview === "none" ? `The original is ${formatTileBytes(sizeBytes)}.` : undefined}
          attachmentId={attachmentId}
          filename={filename}
          scope={scope}
          onCannotShow={() => setImageFailed(true)}
        />
        {(content.phase === "idle" || imageFailed) && (
          <div className="flex justify-center pb-3">
            {content.phase === "ready" ? (
              <a href={content.url} download={filename} className="btn btn-sm hit-44">
                <Download aria-hidden className="h-3.5 w-3.5" />
                Download original
              </a>
            ) : (
              <button type="button" onClick={() => setWanted(true)} className="btn btn-sm hit-44">
                <Download aria-hidden className="h-3.5 w-3.5" />
                Get original
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
  if (content.phase === "loading") {
    return (
      <span role="status" className="inline-flex items-center gap-2 text-ui text-fg-3">
        <Loader2 aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
        Opening original…
      </span>
    );
  }
  if (content.phase === "error") {
    return <p role="alert" className="px-4 text-center text-ui text-fg-2">{content.message}</p>;
  }
  if (content.phase === "idle") {
    return (
      <div className="flex flex-col items-center gap-2 text-center">
        <p className="px-4 text-ui text-fg-2">No inline preview for this file.</p>
        <button type="button" onClick={() => setWanted(true)} className="btn btn-primary btn-sm hit-44">
          <Download aria-hidden className="h-3.5 w-3.5" />
          Get original
        </button>
      </div>
    );
  }
  if (content.text !== null) {
    return (
      <pre tabIndex={0} aria-label={`Original contents of ${filename}`} className="sent-att-text">
        {content.text}
        {content.cut ? "\n… The preview ends here. Download the file to see the rest." : ""}
      </pre>
    );
  }
  return (
    <a href={content.url} download={filename} className="btn btn-primary btn-sm hit-44">
      <Download aria-hidden className="h-3.5 w-3.5" />
      Download original
    </a>
  );
}
