import {
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  type AttachmentDraftItem,
  type AttachmentDraftItemState
} from "@luka-ai-hub/core/attachments";

export type AttachmentPreparingStage =
  | "idle"
  | "decoding"
  | "scanning"
  | "extracting"
  | "ocr"
  | "ready";

export interface AttachmentTileView {
  item: AttachmentDraftItem;
  previewUrl?: string | null;
  preparingStage?: AttachmentPreparingStage;
  preparingLabel?: string | null;
  isPlaceholder?: boolean;
  hasEntered?: boolean;
  errorMessage?: string | null;
}

export interface AttachmentTileUndoSnapshot {
  tile: AttachmentTileView;
  index: number;
  removedAt: number;
}

export interface AttachmentStripState {
  tiles: AttachmentTileView[];
  undo: AttachmentTileUndoSnapshot | null;
  viewerItemId: string | null;
  announcement: string;
}

export interface StripTransitionResult {
  state: AttachmentStripState;
  revokedUrls: string[];
}

export interface TileProgressUpdate {
  clientItemId: string;
  acknowledgedBytes?: number;
  sizeBytes?: number;
  state?: AttachmentDraftItemState;
  preparingStage?: AttachmentPreparingStage;
  preparingLabel?: string | null;
  statusNote?: string | null;
  errorMessage?: string | null;
}

export function createEmptyStripState(): AttachmentStripState {
  return {
    tiles: [],
    undo: null,
    viewerItemId: null,
    announcement: ""
  };
}

function isBlobUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && url.startsWith("blob:");
}

function collectUnusedBlobUrls(
  urls: Array<string | null | undefined>,
  stillActiveTiles: AttachmentTileView[],
  undoTile?: AttachmentTileView | null
): string[] {
  const kept = new Set<string>();
  for (const tile of stillActiveTiles) {
    if (isBlobUrl(tile.previewUrl)) kept.add(tile.previewUrl);
  }
  if (undoTile && isBlobUrl(undoTile.previewUrl)) {
    kept.add(undoTile.previewUrl);
  }
  const toRevoke: string[] = [];
  for (const url of urls) {
    if (isBlobUrl(url) && !kept.has(url) && !toRevoke.includes(url)) {
      toRevoke.push(url);
    }
  }
  return toRevoke;
}

export function revokePreviewUrls(
  urls: string[],
  revokeFn: ((url: string) => void) | undefined = typeof URL !== "undefined" &&
  typeof URL.revokeObjectURL === "function"
    ? (u) => URL.revokeObjectURL(u)
    : undefined
): void {
  if (!revokeFn) return;
  for (const url of urls) {
    if (isBlobUrl(url)) {
      try {
        revokeFn(url);
      } catch {
        // Best-effort revocation; ignore invalid or already-revoked object URLs.
      }
    }
  }
}

export function addPlaceholderTiles(
  state: AttachmentStripState,
  incoming: AttachmentTileView[],
  maxFiles = ATTACHMENT_MAX_FILES_PER_MESSAGE
): StripTransitionResult {
  if (incoming.length === 0 || state.tiles.length >= maxFiles) {
    return { state, revokedUrls: [] };
  }
  const existingIds = new Set(state.tiles.map((t) => t.item.clientItemId));
  const added: AttachmentTileView[] = [];
  const rejectedUrls: Array<string | null | undefined> = [];

  for (const raw of incoming) {
    const id = raw.item.clientItemId;
    if (!id || existingIds.has(id) || state.tiles.length + added.length >= maxFiles) {
      rejectedUrls.push(raw.previewUrl);
      continue;
    }
    existingIds.add(id);
    added.push({
      ...raw,
      isPlaceholder: raw.isPlaceholder ?? true,
      hasEntered: raw.hasEntered ?? false
    });
  }

  if (added.length === 0) {
    return {
      state,
      revokedUrls: collectUnusedBlobUrls(rejectedUrls, state.tiles, state.undo?.tile)
    };
  }

  const nextTiles = [...state.tiles, ...added];
  const label =
    added.length === 1
      ? `Attached ${added[0]!.item.filename}`
      : `Attached ${added.length} files`;
  return {
    state: {
      ...state,
      tiles: nextTiles,
      announcement: label
    },
    revokedUrls: collectUnusedBlobUrls(rejectedUrls, nextTiles, state.undo?.tile)
  };
}

export function updateTileInPlace(
  state: AttachmentStripState,
  clientItemId: string,
  patch: Partial<Omit<AttachmentTileView, "item">> & { item?: Partial<AttachmentDraftItem> }
): StripTransitionResult {
  const idx = state.tiles.findIndex((t) => t.item.clientItemId === clientItemId);
  if (idx < 0) {
    const unused = patch.previewUrl ? [patch.previewUrl] : [];
    return {
      state,
      revokedUrls: collectUnusedBlobUrls(unused, state.tiles, state.undo?.tile)
    };
  }

  const prev = state.tiles[idx]!;
  const nextItem: AttachmentDraftItem = patch.item
    ? { ...prev.item, ...patch.item }
    : prev.item;
  const nextTile: AttachmentTileView = {
    ...prev,
    ...patch,
    item: nextItem,
    isPlaceholder: patch.isPlaceholder ?? false,
    hasEntered: patch.hasEntered ?? true
  };
  const nextTiles = state.tiles.slice();
  nextTiles[idx] = nextTile;

  const obsolete =
    prev.previewUrl && prev.previewUrl !== nextTile.previewUrl ? [prev.previewUrl] : [];

  return {
    state: {
      ...state,
      tiles: nextTiles
    },
    revokedUrls: collectUnusedBlobUrls(obsolete, nextTiles, state.undo?.tile)
  };
}

export function applyProgressBatch(
  state: AttachmentStripState,
  updates: TileProgressUpdate[]
): StripTransitionResult {
  if (updates.length === 0 || state.tiles.length === 0) {
    return { state, revokedUrls: [] };
  }

  const byId = new Map<string, TileProgressUpdate>();
  for (const update of updates) {
    const prev = byId.get(update.clientItemId);
    byId.set(update.clientItemId, prev ? { ...prev, ...update } : update);
  }

  let changed = false;
  const nextTiles = state.tiles.map((tile) => {
    const u = byId.get(tile.item.clientItemId);
    if (!u) return tile;
    changed = true;
    const nextSize = u.sizeBytes ?? tile.item.sizeBytes;
    const nextAck =
      u.acknowledgedBytes !== undefined
        ? Math.max(0, nextSize > 0 ? Math.min(nextSize, u.acknowledgedBytes) : u.acknowledgedBytes)
        : tile.item.acknowledgedBytes;
    return {
      ...tile,
      isPlaceholder: false,
      hasEntered: true,
      preparingStage: u.preparingStage ?? tile.preparingStage,
      preparingLabel:
        u.preparingLabel !== undefined ? u.preparingLabel : tile.preparingLabel,
      errorMessage:
        u.errorMessage !== undefined ? u.errorMessage : tile.errorMessage,
      item: {
        ...tile.item,
        sizeBytes: nextSize,
        acknowledgedBytes: nextAck,
        state: u.state ?? tile.item.state,
        statusNote: u.statusNote !== undefined ? u.statusNote : tile.item.statusNote
      }
    };
  });

  if (!changed) {
    return { state, revokedUrls: [] };
  }

  return {
    state: {
      ...state,
      tiles: nextTiles
    },
    revokedUrls: []
  };
}

export function reorderTile(
  state: AttachmentStripState,
  fromIndex: number,
  toIndex: number
): StripTransitionResult {
  const len = state.tiles.length;
  if (len <= 1 || fromIndex < 0 || fromIndex >= len) {
    return { state, revokedUrls: [] };
  }
  const clampedTarget = Math.max(0, Math.min(len - 1, toIndex));
  if (clampedTarget === fromIndex) {
    return { state, revokedUrls: [] };
  }
  const nextTiles = state.tiles.slice();
  const [moved] = nextTiles.splice(fromIndex, 1);
  if (!moved) return { state, revokedUrls: [] };
  nextTiles.splice(clampedTarget, 0, { ...moved, hasEntered: true });
  return {
    state: {
      ...state,
      tiles: nextTiles,
      announcement: `Moved ${moved.item.filename} to position ${clampedTarget + 1} of ${len}`
    },
    revokedUrls: []
  };
}

export function moveTileByDelta(
  state: AttachmentStripState,
  clientItemId: string,
  delta: -1 | 1
): StripTransitionResult {
  const index = state.tiles.findIndex((t) => t.item.clientItemId === clientItemId);
  if (index < 0) return { state, revokedUrls: [] };
  return reorderTile(state, index, index + delta);
}

export function removeTile(
  state: AttachmentStripState,
  clientItemId: string,
  opts: { allowUndo?: boolean; now?: number } = {}
): StripTransitionResult {
  const index = state.tiles.findIndex((t) => t.item.clientItemId === clientItemId);
  if (index < 0) return { state, revokedUrls: [] };

  const removed = state.tiles[index]!;
  const nextTiles = state.tiles.slice();
  nextTiles.splice(index, 1);

  const allowUndo = opts.allowUndo !== false;
  const supersededUndoUrl = state.undo?.tile.previewUrl;
  const nextUndo: AttachmentTileUndoSnapshot | null = allowUndo
    ? {
        tile: { ...removed, hasEntered: true },
        index,
        removedAt: opts.now ?? Date.now()
      }
    : null;

  const obsoleteUrls: Array<string | null | undefined> = [];
  if (supersededUndoUrl) obsoleteUrls.push(supersededUndoUrl);
  if (!allowUndo) obsoleteUrls.push(removed.previewUrl);

  return {
    state: {
      tiles: nextTiles,
      undo: nextUndo,
      viewerItemId: state.viewerItemId === clientItemId ? null : state.viewerItemId,
      announcement: `Removed ${removed.item.filename}`
    },
    revokedUrls: collectUnusedBlobUrls(obsoleteUrls, nextTiles, nextUndo?.tile)
  };
}

export function undoRemoveTile(state: AttachmentStripState): StripTransitionResult {
  if (!state.undo) return { state, revokedUrls: [] };
  const snapshot = state.undo;
  if (state.tiles.some((t) => t.item.clientItemId === snapshot.tile.item.clientItemId)) {
    return {
      state: { ...state, undo: null },
      revokedUrls: []
    };
  }
  const nextTiles = state.tiles.slice();
  const insertAt = Math.max(0, Math.min(nextTiles.length, snapshot.index));
  nextTiles.splice(insertAt, 0, { ...snapshot.tile, hasEntered: true });
  return {
    state: {
      ...state,
      tiles: nextTiles,
      undo: null,
      announcement: `Restored ${snapshot.tile.item.filename}`
    },
    revokedUrls: []
  };
}

export function dismissUndo(state: AttachmentStripState): StripTransitionResult {
  if (!state.undo) return { state, revokedUrls: [] };
  const url = state.undo.tile.previewUrl;
  return {
    state: {
      ...state,
      undo: null
    },
    revokedUrls: collectUnusedBlobUrls([url], state.tiles, null)
  };
}

export function cancelTileUpload(
  state: AttachmentStripState,
  clientItemId: string
): StripTransitionResult {
  const idx = state.tiles.findIndex((t) => t.item.clientItemId === clientItemId);
  if (idx < 0) return { state, revokedUrls: [] };
  const tile = state.tiles[idx]!;
  if (tile.item.state !== "uploading" && tile.item.state !== "pending_local") {
    return { state, revokedUrls: [] };
  }
  const nextTiles = state.tiles.slice();
  nextTiles[idx] = {
    ...tile,
    hasEntered: true,
    item: {
      ...tile.item,
      state: "paused",
      statusNote: "Upload cancelled"
    }
  };
  return {
    state: {
      ...state,
      tiles: nextTiles,
      announcement: `Cancelled upload for ${tile.item.filename}`
    },
    revokedUrls: []
  };
}

export function retryTile(
  state: AttachmentStripState,
  clientItemId: string
): StripTransitionResult {
  const idx = state.tiles.findIndex((t) => t.item.clientItemId === clientItemId);
  if (idx < 0) return { state, revokedUrls: [] };
  const tile = state.tiles[idx]!;
  if (
    tile.item.state !== "error" &&
    tile.item.state !== "paused" &&
    tile.item.state !== "needs_reselect"
  ) {
    return { state, revokedUrls: [] };
  }
  const nextState: AttachmentDraftItemState = tile.item.uploadId ? "uploading" : "pending_local";
  const nextTiles = state.tiles.slice();
  nextTiles[idx] = {
    ...tile,
    hasEntered: true,
    errorMessage: null,
    item: {
      ...tile.item,
      state: nextState,
      statusNote: null
    }
  };
  return {
    state: {
      ...state,
      tiles: nextTiles,
      announcement: `Retrying ${tile.item.filename}`
    },
    revokedUrls: []
  };
}

export function syncStripWithServerDraft(
  state: AttachmentStripState,
  serverItems: AttachmentDraftItem[]
): StripTransitionResult {
  const prevById = new Map<string, AttachmentTileView>();
  for (const tile of state.tiles) {
    prevById.set(tile.item.clientItemId, tile);
  }

  const nextIds = new Set<string>();
  const nextTiles: AttachmentTileView[] = serverItems.map((item) => {
    nextIds.add(item.clientItemId);
    const existing = prevById.get(item.clientItemId);
    return {
      item,
      previewUrl: existing?.previewUrl ?? null,
      preparingStage: existing?.preparingStage ?? (item.state === "ready" ? "ready" : "idle"),
      preparingLabel: existing?.preparingLabel ?? null,
      isPlaceholder: false,
      hasEntered: existing ? true : false,
      errorMessage: item.state === "error" ? (existing?.errorMessage ?? item.statusNote ?? null) : null
    };
  });

  const droppedUrls: Array<string | null | undefined> = [];
  for (const prev of state.tiles) {
    if (!nextIds.has(prev.item.clientItemId)) {
      droppedUrls.push(prev.previewUrl);
    }
  }

  return {
    state: {
      ...state,
      tiles: nextTiles,
      viewerItemId:
        state.viewerItemId && nextIds.has(state.viewerItemId) ? state.viewerItemId : null
    },
    revokedUrls: collectUnusedBlobUrls(droppedUrls, nextTiles, state.undo?.tile)
  };
}

export function clearStrip(state: AttachmentStripState): StripTransitionResult {
  const urls = state.tiles.map((t) => t.previewUrl);
  if (state.undo?.tile.previewUrl) urls.push(state.undo.tile.previewUrl);
  return {
    state: createEmptyStripState(),
    revokedUrls: collectUnusedBlobUrls(urls, [], null)
  };
}

export function openTileViewer(
  state: AttachmentStripState,
  clientItemId: string
): AttachmentStripState {
  if (!state.tiles.some((t) => t.item.clientItemId === clientItemId)) {
    return state;
  }
  return { ...state, viewerItemId: clientItemId };
}

export function closeTileViewer(state: AttachmentStripState): AttachmentStripState {
  if (!state.viewerItemId) return state;
  return { ...state, viewerItemId: null };
}

export interface ProgressBatcher {
  push: (update: TileProgressUpdate) => void;
  flushNow: () => void;
  dispose: () => void;
}

/**
 * Coalesces rapid byte progress updates into at most one React state flush per animation frame.
 */
export function createProgressBatcher(
  onFlush: (updates: TileProgressUpdate[]) => void,
  scheduleFrame?: {
    request: (cb: () => void) => number;
    cancel: (handle: number) => void;
  }
): ProgressBatcher {
  const pending = new Map<string, TileProgressUpdate>();
  let frameHandle: number | null = null;
  let disposed = false;

  const req =
    scheduleFrame?.request ??
    (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
      ? (cb: () => void) => window.requestAnimationFrame(cb)
      : (cb: () => void) => Number(setTimeout(cb, 16)));
  const cancel =
    scheduleFrame?.cancel ??
    (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function"
      ? (handle: number) => window.cancelAnimationFrame(handle)
      : (handle: number) => clearTimeout(handle));

  const flushNow = () => {
    if (frameHandle !== null) {
      cancel(frameHandle);
      frameHandle = null;
    }
    if (disposed || pending.size === 0) return;
    const batch = Array.from(pending.values());
    pending.clear();
    onFlush(batch);
  };

  const push = (update: TileProgressUpdate) => {
    if (disposed) return;
    const prev = pending.get(update.clientItemId);
    pending.set(update.clientItemId, prev ? { ...prev, ...update } : update);
    if (frameHandle === null) {
      frameHandle = req(() => {
        frameHandle = null;
        if (!disposed && pending.size > 0) {
          const batch = Array.from(pending.values());
          pending.clear();
          onFlush(batch);
        }
      });
    }
  };

  const dispose = () => {
    disposed = true;
    if (frameHandle !== null) {
      cancel(frameHandle);
      frameHandle = null;
    }
    pending.clear();
  };

  return { push, flushNow, dispose };
}

export function tileProgressFraction(item: AttachmentDraftItem): number {
  if (item.sizeBytes <= 0) {
    return item.state === "ready" || item.state === "redacted" ? 1 : 0;
  }
  const raw = item.acknowledgedBytes / item.sizeBytes;
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(1, raw));
}

export function formatTileBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** The kind of file in words he uses. A MIME type only where there is no better name. */
export function fileTypeLabel(mimeType: string, filename: string): string {
  const name = filename.toLowerCase();
  if (mimeType === "application/pdf" || name.endsWith(".pdf")) return "PDF";
  if (/\.docx?$/.test(name) || mimeType.includes("wordprocessingml")) return "Word document";
  if (/\.xlsx?$/.test(name) || mimeType.includes("spreadsheetml")) return "Spreadsheet";
  if (/\.pptx?$/.test(name) || mimeType.includes("presentationml")) return "Slides";
  const picture = /^image\/(jpeg|png|webp|gif|heic|heif)$/.exec(mimeType.toLowerCase());
  if (picture) return `${picture[1]!.toUpperCase()} picture`;
  return mimeType;
}

export function tileStatusLabel(tile: AttachmentTileView): string {
  const { item } = tile;
  if (tile.isPlaceholder) return "Adding…";
  switch (item.state) {
    case "uploading": {
      const pct = Math.round(tileProgressFraction(item) * 100);
      return `Uploading ${pct}%`;
    }
    case "paused":
      return item.statusNote || "Paused";
    case "needs_reselect":
      return "Reselect";
    case "quarantined":
      return "Warning";
    case "blocked":
      return "Blocked";
    case "redacted":
      return "Redacted";
    case "error":
      return tile.errorMessage || "Failed";
    case "pending_local":
      return "Pending";
    case "ready":
      return formatTileBytes(item.sizeBytes);
  }
}

export function tilePreparationLabel(tile: AttachmentTileView): string | null {
  if (tile.preparingLabel) return tile.preparingLabel;
  switch (tile.preparingStage) {
    case "decoding":
      return "Preparing image…";
    case "scanning":
      return "Safety scan…";
    case "extracting":
      return "Extracting pages…";
    case "ocr":
      return "Running OCR…";
    default:
      return null;
  }
}

export function tileAriaLabel(
  tile: AttachmentTileView,
  index: number,
  total: number,
  /** What the agent will get of it, once that is known. */
  delivery?: string
): string {
  const parts = [
    `${tile.item.filename}`,
    `attachment ${index + 1} of ${total}`,
    tileStatusLabel(tile),
    ...(delivery ? [delivery] : [])
  ];
  const prep = tilePreparationLabel(tile);
  if (prep) parts.push(prep);
  parts.push(
    tile.item.destination === "workspace_copy"
      ? `Also add to workspace${tile.item.workspaceRelPath ? ` at ${tile.item.workspaceRelPath}` : ""}`
      : "Agent only"
  );
  return parts.join(", ");
}

const FIXTURE_IMAGE_SVG = [
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 96'>",
  "<rect x='8' y='12' width='80' height='72' rx='10' fill='none' stroke='currentColor' stroke-width='4'/>",
  "<circle cx='34' cy='38' r='10' fill='currentColor'/>",
  "<path d='M18 72 L40 50 L56 64 L68 54 L80 72' fill='none' stroke='currentColor' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'/>",
  "</svg>"
].join("");

export const FIXTURE_PREVIEW_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(FIXTURE_IMAGE_SVG)}`;

export function createAttachmentStripFixtures(): AttachmentStripState {
  const tiles: AttachmentTileView[] = [
    {
      item: {
        clientItemId: "fix_img_1",
        attachmentId: "att_fix_img_1",
        uploadId: "upl_fix_img_1",
        filename: "error-screenshot.png",
        mimeType: "image/png",
        sizeBytes: 245_760,
        acknowledgedBytes: 245_760,
        state: "ready",
        destination: "agent_only",
        workspaceRelPath: null,
        selection: { resizePreset: "balanced", mode: "auto" },
        safetyStatus: "clean"
      },
      previewUrl: FIXTURE_PREVIEW_DATA_URL,
      preparingStage: "ready",
      hasEntered: true,
      isPlaceholder: false
    },
    {
      item: {
        clientItemId: "fix_pdf_2",
        attachmentId: null,
        uploadId: "upl_fix_pdf_2",
        filename: "architecture-spec.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1_240_000,
        acknowledgedBytes: 768_800,
        state: "uploading",
        destination: "workspace_copy",
        workspaceRelPath: "docs/architecture-spec.pdf",
        selection: { pages: [2, 4], pageRange: "2,4", mode: "extract" },
        safetyStatus: "pending"
      },
      preparingStage: "extracting",
      preparingLabel: "Extracting pages…",
      hasEntered: true,
      isPlaceholder: false
    },
    {
      item: {
        clientItemId: "fix_warn_3",
        attachmentId: "att_fix_warn_3",
        uploadId: "upl_fix_warn_3",
        filename: "staging.env.example",
        mimeType: "text/plain",
        sizeBytes: 4_096,
        acknowledgedBytes: 4_096,
        state: "quarantined",
        destination: "agent_only",
        workspaceRelPath: null,
        selection: null,
        safetyStatus: "warning",
        statusNote: "Potential token detected; review before sending."
      },
      preparingStage: "ready",
      hasEntered: true,
      isPlaceholder: false
    },
    {
      item: {
        clientItemId: "fix_err_4",
        attachmentId: null,
        uploadId: null,
        filename: "whiteboard.heic",
        mimeType: "image/heic",
        sizeBytes: 3_420_000,
        acknowledgedBytes: 0,
        state: "error",
        destination: "agent_only",
        workspaceRelPath: null,
        selection: null,
        safetyStatus: null
      },
      preparingStage: "idle",
      errorMessage: "Connection interrupted",
      hasEntered: true,
      isPlaceholder: false
    }
  ];

  return {
    tiles,
    undo: null,
    viewerItemId: null,
    announcement: ""
  };
}

export interface TraySummary {
  count: number;
  countLabel: string;
  /** Up to three, in order: the rest are "+more". */
  thumbs: AttachmentTileView[];
  more: number;
  /** What kinds, or how far adding has come, or what blocks. */
  detail: string;
  attention: boolean;
  ariaLabel: string;
}

const SUMMARY_THUMBS = 3;

function kindWord(tile: AttachmentTileView): "picture" | "PDF" | "text" | "file" {
  const mime = tile.item.mimeType.toLowerCase();
  const name = tile.item.filename.toLowerCase();
  if (mime.startsWith("image/")) return "picture";
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "PDF";
  if (mime.startsWith("text/") || /\.(txt|md|log|csv|json)$/.test(name)) return "text";
  return "file";
}

/**
 * The phone tray's one row (iPhone audit F60 B): how many, a few thumbnails, and the one thing to
 * know. Its words name every file in order for VoiceOver, so nothing is hidden by the summary.
 */
export function traySummary(tiles: readonly AttachmentTileView[]): TraySummary {
  const count = tiles.length;
  const countLabel = count === 1 ? "1 file" : `${count} files`;
  const thumbs = tiles.slice(0, SUMMARY_THUMBS);
  const states = tiles.map((t) => (t.isPlaceholder ? "uploading" : t.item.state));
  const done = states.filter((s) => s === "ready" || s === "redacted").length;
  const adding = states.some((s) => s === "uploading" || s === "paused");
  const blocked = states.filter((s) => s === "blocked" || s === "quarantined" || s === "needs_reselect" || s === "error").length;
  let detail: string;
  if (blocked > 0) detail = blocked === 1 ? "1 needs a look" : `${blocked} need a look`;
  else if (adding) detail = `Adding ${Math.min(done + 1, count)} of ${count}`;
  else {
    const counts = new Map<string, number>();
    for (const tile of tiles) counts.set(kindWord(tile), (counts.get(kindWord(tile)) ?? 0) + 1);
    detail = [...counts.entries()]
      .map(([kind, n]) => (n === 1 ? `1 ${kind}` : `${n} ${kind === "text" ? "texts" : `${kind}s`}`))
      .join(" · ");
  }
  const names = tiles.map((t) => t.item.filename).join(", ");
  return {
    count,
    countLabel,
    thumbs,
    more: Math.max(0, count - SUMMARY_THUMBS),
    detail,
    attention: blocked > 0,
    ariaLabel: `${countLabel} attached, in order: ${names}. ${detail}. Open the list`
  };
}
