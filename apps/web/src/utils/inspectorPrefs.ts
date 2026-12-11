/**
 * The inspector shell (ADR 0048 D1, report 5.4 "Chrome and persistence"): width, open state and
 * view, remembered per project. Pure helpers so the rules are testable without a DOM.
 */

export const INSPECTOR_WIDTH_MIN = 260;
export const INSPECTOR_WIDTH_MAX = 480;
export const INSPECTOR_WIDTH_DEFAULT = 340;
/** At or above this window width the inspector pushes the thread; below it, it overlays. */
export const INSPECTOR_PUSH_MIN = 1100;
/** Below this the inspector is a sheet (iPhone, iPad portrait). */
export const INSPECTOR_PANEL_MIN = 1024;

/** The overview and its four drill-ins, in ⌥⌘1–4 order. */
export const INSPECTOR_DETAIL_VIEWS = ["changes", "files", "context", "health"] as const;
export type InspectorDetailView = (typeof INSPECTOR_DETAIL_VIEWS)[number];
export type InspectorView = "overview" | InspectorDetailView;

export interface InspectorPrefs {
  open: boolean;
  width: number;
  view: InspectorView;
}

export const INSPECTOR_PREFS_DEFAULT: InspectorPrefs = {
  // The inspector starts closed (ADR 0048 decision 5).
  open: false,
  width: INSPECTOR_WIDTH_DEFAULT,
  view: "overview"
};

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

const KEY_PREFIX = "luka_hub_inspector:";

export function inspectorPrefsKey(projectId: string): string {
  return `${KEY_PREFIX}${projectId || "global"}`;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function clampInspectorWidth(px: number): number {
  if (!Number.isFinite(px)) return INSPECTOR_WIDTH_DEFAULT;
  return Math.round(Math.min(INSPECTOR_WIDTH_MAX, Math.max(INSPECTOR_WIDTH_MIN, px)));
}

function isView(value: unknown): value is InspectorView {
  return value === "overview" || (INSPECTOR_DETAIL_VIEWS as readonly unknown[]).includes(value);
}

export function readInspectorPrefs(projectId: string, storage?: StorageLike | null): InspectorPrefs {
  const store = resolveStorage(storage);
  try {
    const raw = store?.getItem(inspectorPrefsKey(projectId));
    if (!raw) return { ...INSPECTOR_PREFS_DEFAULT };
    const parsed = JSON.parse(raw) as Partial<Record<keyof InspectorPrefs, unknown>>;
    return {
      open: parsed.open === true,
      width: typeof parsed.width === "number" ? clampInspectorWidth(parsed.width) : INSPECTOR_WIDTH_DEFAULT,
      view: isView(parsed.view) ? parsed.view : "overview"
    };
  } catch {
    return { ...INSPECTOR_PREFS_DEFAULT };
  }
}

export function writeInspectorPrefs(
  projectId: string,
  prefs: InspectorPrefs,
  storage?: StorageLike | null
): void {
  const store = resolveStorage(storage);
  try {
    store?.setItem(
      inspectorPrefsKey(projectId),
      JSON.stringify({ open: prefs.open, width: clampInspectorWidth(prefs.width), view: prefs.view })
    );
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export type InspectorLayout = "push" | "overlay" | "sheet";

/** Push at ≥ 1100 px, overlay from 1024 px, a sheet below. */
export function inspectorLayout(windowWidth: number): InspectorLayout {
  if (windowWidth >= INSPECTOR_PUSH_MIN) return "push";
  if (windowWidth >= INSPECTOR_PANEL_MIN) return "overlay";
  return "sheet";
}

export type InspectorShortcut =
  | { kind: "toggle" }
  | { kind: "changes" }
  | { kind: "view"; view: InspectorDetailView };

type KeyLike = Pick<KeyboardEvent, "code" | "altKey" | "metaKey" | "ctrlKey" | "shiftKey">;

/**
 * ⌥⌘I shows or hides the inspector (Apple's naming); ⌥⌘1–4 open Changes, Files, Context and
 * Health. Read from `code`, because ⌥ changes `key` on a Mac keyboard. ⌃ stands in for ⌘ off a Mac.
 */
export function inspectorShortcut(e: KeyLike): InspectorShortcut | null {
  // ⌘⇧D opens Changes, as in Claude Code desktop (report 5.4).
  if (e.code === "KeyD" && e.shiftKey && !e.altKey && (e.metaKey || e.ctrlKey)) return { kind: "changes" };
  if (!e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey)) return null;
  if (e.code === "KeyI") return { kind: "toggle" };
  const digit = /^Digit([1-4])$/.exec(e.code);
  if (digit) return { kind: "view", view: INSPECTOR_DETAIL_VIEWS[Number(digit[1]) - 1]! };
  return null;
}
