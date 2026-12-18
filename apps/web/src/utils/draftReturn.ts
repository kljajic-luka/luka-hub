/**
 * Esc from a new draft goes back to the thread Luka came from (ADR 0079 decision 2). Pure rules,
 * so the key handling can be tested without a page; `useDraftReturn` wires them up.
 */

export interface DraftReturnTarget {
  threadId: string;
  workspaceId: string;
}

export interface EscapeLike {
  key: string;
  defaultPrevented: boolean;
  isComposing?: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Open layers that own Esc first: menus, popovers, dialogs, listboxes. */
export const NESTED_LAYER =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-esc-layer]';

/**
 * Where a draft returns to. Only a draft opened from a thread has somewhere to go back to;
 * a second New from a draft keeps the first thread, so Esc never lands on another draft.
 */
export function nextReturnTarget(
  current: DraftReturnTarget | null,
  from: { viewMode: string; threadId: string | null; workspaceId: string | null }
): DraftReturnTarget | null {
  if (from.viewMode === "thread" && from.threadId && from.workspaceId) return { threadId: from.threadId, workspaceId: from.workspaceId };
  if (from.viewMode === "thread" && !from.threadId) return current;
  return null;
}

/**
 * Whether this key press takes Luka back. A modifier, an IME composition, a handler that already
 * used the key, an open layer or a field other than the message box all keep the draft where it is.
 */
export function escapeReturns(
  e: EscapeLike,
  ctx: { hasTarget: boolean; layerOpen: boolean; inOtherField: boolean }
): boolean {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  return ctx.hasTarget && !ctx.layerOpen && !ctx.inOtherField;
}
