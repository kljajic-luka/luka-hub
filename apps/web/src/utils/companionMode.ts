// Settings → Companion (ADR 0048 decision 7): On, Quiet or Off, remembered on this device,
// plus "Hide for this session", which lasts until the app reloads.
import { useSyncExternalStore } from "react";
import { COMPANION_MODE_KEY, parseCompanionMode, type CompanionMode } from "./companionPolicy.ts";

export interface CompanionPrefs {
  mode: CompanionMode;
  hiddenThisSession: boolean;
}

let hidden = false;
/** The mode when storage can't be written (private mode). */
let fallback: CompanionMode | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readCompanionMode(): CompanionMode {
  try {
    return parseCompanionMode(store()?.getItem(COMPANION_MODE_KEY));
  } catch {
    return "on";
  }
}

/** Picking a mode also brings back a companion hidden for the session. */
export function writeCompanionMode(mode: CompanionMode): void {
  try {
    store()?.setItem(COMPANION_MODE_KEY, mode);
    fallback = null;
  } catch {
    fallback = mode;
  }
  hidden = false;
  emit();
}
export function hideCompanionForSession(): void {
  hidden = true;
  emit();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === COMPANION_MODE_KEY) fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

const snapshot = () => `${fallback ?? readCompanionMode()}|${hidden ? 1 : 0}`;

export function useCompanionPrefs(): CompanionPrefs {
  const [mode, hid] = useSyncExternalStore(subscribe, snapshot, () => "on|0").split("|");
  return { mode: parseCompanionMode(mode), hiddenThisSession: hid === "1" };
}

/** Outside React: what Soot may do right now. Hidden for the session counts as Off. */
export function companionModeNow(): CompanionMode {
  return hidden ? "off" : (fallback ?? readCompanionMode());
}

/** For tests. */
export function resetCompanionPrefs(): void {
  hidden = false;
  fallback = null;
  emit();
}

export const COMPANION_MODE_LABELS: Record<CompanionMode, string> = { on: "On", quiet: "Quiet", off: "Off" };
export const COMPANION_MODE_HINTS: Record<CompanionMode, string> = {
  on: "Says what the agent is doing, at most every 30 s.",
  quiet: "Speaks only for Needs you, Done and Failed.",
  off: "Hidden."
};
