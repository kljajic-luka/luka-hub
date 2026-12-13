export interface DropEntryLike {
  isDirectory?: boolean;
  name?: string;
}

export interface DropItemLike {
  kind?: string;
  type?: string;
  getAsFile?: () => File | null;
  webkitGetAsEntry?: () => DropEntryLike | null;
}

export interface DropDataTransferLike {
  items?: ArrayLike<DropItemLike> | Iterable<DropItemLike> | null;
  files?: ArrayLike<File> | Iterable<File> | null;
  types?: ArrayLike<string> | Iterable<string> | null;
  dropEffect?: string;
}

export interface DropExtractionResult {
  files: File[];
  skippedDirectories: string[];
  unreadableCount: number;
}

export interface DropZoneState {
  depth: number;
  active: boolean;
  cancelledByEscape: boolean;
  fileCountHint: number | null;
}

export type DropZoneAction =
  | { type: "drag_enter"; fileCountHint?: number | null }
  | { type: "drag_over"; fileCountHint?: number | null }
  | { type: "drag_leave" }
  | { type: "leave_window" }
  | { type: "escape_cancel" }
  | { type: "drop" }
  | { type: "drag_end" }
  | { type: "reset" };

const IDLE_STATE: DropZoneState = {
  depth: 0,
  active: false,
  cancelledByEscape: false,
  fileCountHint: null
};

function toArray<T>(list: ArrayLike<T> | Iterable<T> | null | undefined): T[] {
  if (!list) return [];
  try {
    return Array.from(list);
  } catch {
    return [];
  }
}

export function createDropZoneState(): DropZoneState {
  return IDLE_STATE;
}

export function shouldAcceptDrop(state: DropZoneState): boolean {
  return !state.cancelledByEscape;
}

export function hasFileDragPayload(dt: DropDataTransferLike | null | undefined): boolean {
  if (!dt) return false;
  const types = toArray(dt.types);
  if (types.includes("Files")) return true;
  const items = toArray(dt.items);
  if (items.some((item) => item?.kind === "file")) return true;
  const files = toArray(dt.files);
  return files.length > 0;
}

export function countDraggedFilesHint(dt: DropDataTransferLike | null | undefined): number | null {
  if (!dt) return null;
  const fileItems = toArray(dt.items).filter((item) => item?.kind === "file");
  if (fileItems.length > 0) return fileItems.length;
  const files = toArray(dt.files);
  return files.length > 0 ? files.length : null;
}

export function extractDroppedFiles(dt: DropDataTransferLike | null | undefined): DropExtractionResult {
  if (!dt) {
    return { files: [], skippedDirectories: [], unreadableCount: 0 };
  }

  const rawFiles: File[] = [];
  const skippedDirectories: string[] = [];
  let unreadableCount = 0;

  for (const item of toArray(dt.items)) {
    if (item?.kind !== "file") continue;
    let entry: DropEntryLike | null = null;
    if (typeof item.webkitGetAsEntry === "function") {
      try {
        entry = item.webkitGetAsEntry();
      } catch {
        entry = null;
      }
    }
    if (entry?.isDirectory) {
      skippedDirectories.push(entry.name || "folder");
      continue;
    }
    const file = typeof item.getAsFile === "function" ? item.getAsFile() : null;
    if (file && typeof file.size === "number" && typeof file.name === "string") {
      rawFiles.push(file);
    } else {
      unreadableCount += 1;
    }
  }

  if (rawFiles.length === 0 && skippedDirectories.length === 0) {
    for (const file of toArray(dt.files)) {
      if (file && typeof file.size === "number" && typeof file.name === "string") {
        rawFiles.push(file);
      }
    }
  }

  const files: File[] = [];
  const seen = new Set<string>();
  for (const file of rawFiles) {
    const key = `${file.name}\0${file.size}\0${file.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    files.push(file);
  }

  return { files, skippedDirectories, unreadableCount };
}

export function dropZoneReducer(state: DropZoneState, action: DropZoneAction): DropZoneState {
  switch (action.type) {
    case "drag_enter": {
      const nextDepth = Math.max(1, state.depth + 1);
      const nextHint = action.fileCountHint ?? state.fileCountHint;
      if (state.cancelledByEscape) {
        return {
          depth: nextDepth,
          active: false,
          cancelledByEscape: true,
          fileCountHint: nextHint
        };
      }
      return {
        depth: nextDepth,
        active: true,
        cancelledByEscape: false,
        fileCountHint: nextHint
      };
    }
    case "drag_over": {
      if (state.cancelledByEscape) return state;
      const nextHint = action.fileCountHint ?? state.fileCountHint;
      if (state.active && state.depth > 0 && state.fileCountHint === nextHint) {
        return state;
      }
      return {
        depth: Math.max(1, state.depth),
        active: true,
        cancelledByEscape: false,
        fileCountHint: nextHint
      };
    }
    case "drag_leave": {
      const nextDepth = Math.max(0, state.depth - 1);
      if (nextDepth === 0) return IDLE_STATE;
      return { ...state, depth: nextDepth };
    }
    case "escape_cancel": {
      if (!state.active && state.cancelledByEscape) return state;
      return { ...state, active: false, cancelledByEscape: true };
    }
    case "leave_window":
    case "drop":
    case "drag_end":
    case "reset": {
      return state === IDLE_STATE ? state : IDLE_STATE;
    }
  }
}

export function createDropEventDeduper(): { claim: (event: object | null | undefined) => boolean } {
  const claimed = new WeakSet<object>();
  return {
    claim(event) {
      if (!event || typeof event !== "object") return true;
      if (claimed.has(event)) return false;
      claimed.add(event);
      return true;
    }
  };
}
