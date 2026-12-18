export const SIDEBAR_COLLAPSED_KEY = "luka_hub_sidebar_collapsed";

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readSidebarCollapsed(storage?: StorageLike | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed: boolean, storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function toggleSidebarCollapsed(
  current: boolean,
  storage?: StorageLike | null
): boolean {
  const next = !current;
  writeSidebarCollapsed(next, storage);
  return next;
}

/** Dock width (ADR 0079 decision 8; was ADR 0048 B4): drag between 270 and 460 px, 350 to start, remembered. */
export const SIDEBAR_WIDTH_KEY = "luka_hub_sidebar_width";
export const SIDEBAR_WIDTH_MIN = 270;
export const SIDEBAR_WIDTH_MAX = 460;
export const SIDEBAR_WIDTH_DEFAULT = 350;

export function clampSidebarWidth(px: number): number {
  if (!Number.isFinite(px)) return SIDEBAR_WIDTH_DEFAULT;
  return Math.round(Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, px)));
}

export function readSidebarWidth(storage?: StorageLike | null): number {
  const store = resolveStorage(storage);
  try {
    const raw = store?.getItem(SIDEBAR_WIDTH_KEY);
    return raw ? clampSidebarWidth(Number(raw)) : SIDEBAR_WIDTH_DEFAULT;
  } catch {
    return SIDEBAR_WIDTH_DEFAULT;
  }
}

export function writeSidebarWidth(px: number, storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  try {
    store?.setItem(SIDEBAR_WIDTH_KEY, String(clampSidebarWidth(px)));
  } catch {
    // Ignore storage errors in restricted contexts
  }
}
