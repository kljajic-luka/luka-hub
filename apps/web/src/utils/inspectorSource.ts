import type { RunOutputRecord } from "../types.ts";
import type { InspectorView } from "./inspectorPrefs.ts";

/**
 * Where a reply opened something from on Mac, so Escape backs out one level and restores the
 * originating message, focus and selection without ever crossing into another thread (ADR 0075).
 */
interface SavedSelection {
  startPath: number[];
  startOffset: number;
  endPath: number[];
  endOffset: number;
  text: string;
}

export interface InspectorReturnPoint {
  messageId: string | null;
  element: HTMLElement | null;
  scrollTop: number | null;
  selection: SavedSelection | null;
  scope: string;
  priorOpen: boolean;
  priorView: InspectorView;
}

export type InspectorItemTarget =
  | {
      kind: "file";
      relPath: string;
      absPath: string;
      workspaceId: string;
      threadId: string | null;
      mode?: "read" | "raw";
      scrollTop?: number;
    }
  | {
      kind: "report";
      output: RunOutputRecord;
      workspaceId: string;
      threadId: string | null;
      mode?: "rendered" | "raw";
      scrollTop?: number;
    };

type InspectorEscapeAction =
  | "keep-editing"
  | "collapse-expanded"
  | "close-inspector-and-restore"
  | "restore-prior-view"
  | "back-to-overview"
  | "none";

export function itemMatchesScope(
  item: Pick<InspectorItemTarget, "workspaceId" | "threadId"> | null | undefined,
  workspaceId: string,
  threadId: string | null
): boolean {
  if (!item) return false;
  return item.workspaceId === workspaceId && item.threadId === threadId;
}

export function canRestoreReturn(
  returnPoint: InspectorReturnPoint | null | undefined,
  currentScope: string
): boolean {
  return Boolean(returnPoint && returnPoint.scope === currentScope);
}

/** One-step Escape resolution for the Mac Inspector and reply-opened views (ADR 0075). */
export function resolveInspectorEscape(state: {
  hasUnsavedComment: boolean;
  hasExpandedOverlay: boolean;
  hasItem: boolean;
  view: InspectorView;
  fromReply: boolean;
  returnPoint: InspectorReturnPoint | null;
  currentScope: string;
}): InspectorEscapeAction {
  if (state.hasUnsavedComment) return "keep-editing";
  if (state.hasExpandedOverlay) return "collapse-expanded";
  const validReturn = state.fromReply && canRestoreReturn(state.returnPoint, state.currentScope);
  if (state.hasItem) {
    if (validReturn && !state.returnPoint!.priorOpen) return "close-inspector-and-restore";
    return "restore-prior-view";
  }
  if (validReturn && state.view !== "overview") {
    if (!state.returnPoint!.priorOpen) return "close-inspector-and-restore";
    return state.returnPoint!.priorView === state.view ? "back-to-overview" : "restore-prior-view";
  }
  if (state.view !== "overview") return "back-to-overview";
  return "none";
}

function nodePath(root: Node, target: Node): number[] | null {
  const path: number[] = [];
  let cur: Node | null = target;
  while (cur && cur !== root) {
    const parent: Node | null = cur.parentNode;
    if (!parent) return null;
    const index = Array.prototype.indexOf.call(parent.childNodes, cur);
    if (index < 0) return null;
    path.push(index);
    cur = parent;
  }
  return cur === root ? path.reverse() : null;
}

function resolveNodePath(root: Node, path: readonly number[]): Node | null {
  let cur: Node = root;
  for (const idx of path) {
    const next = cur.childNodes[idx];
    if (!next) return null;
    cur = next;
  }
  return cur;
}

function messageArticle(messageId: string | null): HTMLElement | null {
  if (!messageId || typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(`article[data-message-id="${CSS.escape(messageId)}"]`);
}

function captureSelection(messageId: string | null): SavedSelection | null {
  if (!messageId || typeof window === "undefined") return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const root = messageArticle(messageId);
  if (!root) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const startPath = nodePath(root, range.startContainer);
  const endPath = nodePath(root, range.endContainer);
  if (!startPath || !endPath) return null;
  const text = range.toString();
  if (!text) return null;
  return { startPath, startOffset: range.startOffset, endPath, endOffset: range.endOffset, text };
}

export function captureReturnPoint(opts: {
  element: HTMLElement | null;
  messageId: string | null;
  scope: string;
  priorOpen: boolean;
  priorView: InspectorView;
  scroller?: HTMLElement | null;
}): InspectorReturnPoint {
  const article = opts.element?.closest?.("article[data-message-id]") as HTMLElement | null;
  const messageId = opts.messageId ?? article?.getAttribute("data-message-id") ?? null;
  const scroller = opts.scroller ?? (typeof document !== "undefined" ? document.querySelector<HTMLElement>("[data-thread-scroll]") : null);
  return {
    messageId,
    element: opts.element,
    scrollTop: scroller ? scroller.scrollTop : null,
    selection: captureSelection(messageId),
    scope: opts.scope,
    priorOpen: opts.priorOpen,
    priorView: opts.priorView
  };
}

/** Restores scroll, focus and verified text selection to the originating reply control/message. */
export function restoreReturnPoint(ret: InspectorReturnPoint | null, currentScope: string): boolean {
  if (!canRestoreReturn(ret, currentScope) || !ret) return false;
  if (typeof document === "undefined") return false;
  const scroller = document.querySelector<HTMLElement>("[data-thread-scroll]");
  if (scroller && ret.scrollTop !== null) {
    scroller.scrollTop = ret.scrollTop;
  }
  const article = messageArticle(ret.messageId);
  if (ret.selection && article) {
    const startNode = resolveNodePath(article, ret.selection.startPath);
    const endNode = resolveNodePath(article, ret.selection.endPath);
    if (startNode && endNode) {
      try {
        const range = document.createRange();
        range.setStart(startNode, ret.selection.startOffset);
        range.setEnd(endNode, ret.selection.endOffset);
        if (range.toString() === ret.selection.text) {
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      } catch {
        // Node offsets no longer match; leave selection untouched rather than selecting wrong text.
      }
    }
  }
  const target = ret.element && ret.element.isConnected ? ret.element : article;
  if (!target) return false;
  if (target === article && !target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
  }
  target.focus({ preventScroll: true });
  return true;
}

let lastReplyClick: { messageId: string; element: HTMLElement | null; at: number } | null = null;
const REPLY_CLICK_TTL_MS = 250;

/** Records the exact reply control clicked (Safari/WebKit do not focus buttons on click). */
export function noteReplyClick(messageId: string, element: HTMLElement | null): void {
  lastReplyClick = { messageId, element, at: Date.now() };
}

/** Reads and clears the most recent reply click if it happened just now. */
export function consumeReplyClick(): { messageId: string; element: HTMLElement | null } | null {
  const hit = lastReplyClick;
  lastReplyClick = null;
  if (!hit || Date.now() - hit.at > REPLY_CLICK_TTL_MS) return null;
  return { messageId: hit.messageId, element: hit.element };
}
