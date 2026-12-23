import { coerceFileMarks } from "@luka-ai-hub/core/fileMarks";
import type { QueuedPrompt } from "./followUps.ts";

/**
 * Follow-ups without files wait in the page while a turn runs. This keeps them in the browser,
 * so a reload or a closed tab does not lose a correction Luka just typed. One with files is
 * kept by the hub (ADR 0064) and is not stored here.
 *
 * Each one goes out under its own id, so a copy that was already sent before the reload (or one
 * restored in two tabs) is answered with the first turn and never runs twice.
 */
const STORAGE_KEY = "luka-hub-queued-texts-v1";
/** A correction older than this is stale: it was meant for a run that is long over. */
export const QUEUED_TEXT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const QUEUED_TEXT_MAX_ITEMS = 20;

type StoredText = Pick<
  QueuedPrompt,
  | "id" | "text" | "provenance" | "agent" | "persona" | "threadId" | "tidyFrame" | "tidyFrameShown" | "fileMarks" | "paused"
  | "mode" | "handoffIntent" | "handoffOverrideMarkdown"
> & { savedAt: number };

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The browser's storage, or nothing when it is blocked (private modes, tests). */
export function safeLocalStorage(): StorageLike | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** The fields worth keeping: everything that decides how the message goes out, none of the page's own flags. */
export function toStoredTexts(queue: readonly QueuedPrompt[], now: number, saved: ReadonlyMap<string, number> = new Map()): StoredText[] {
  return queue
    .filter((item) => !item.files && !item.keep && (item.text.trim().length > 0 || item.fileMarks?.length))
    .slice(-QUEUED_TEXT_MAX_ITEMS)
    .map((item) => ({
      id: item.id,
      text: item.text,
      agent: item.agent,
      threadId: item.threadId,
      ...(item.provenance ? { provenance: item.provenance } : {}),
      ...(item.persona ? { persona: item.persona } : {}),
      ...(item.tidyFrame ? { tidyFrame: item.tidyFrame } : {}),
      ...(item.tidyFrameShown ? { tidyFrameShown: item.tidyFrameShown } : {}),
      ...(item.fileMarks?.length ? { fileMarks: item.fileMarks } : {}),
      ...(item.paused ? { paused: true } : {}),
      ...(item.mode ? { mode: item.mode } : {}),
      ...(item.handoffIntent ? { handoffIntent: item.handoffIntent } : {}),
      ...(item.handoffOverrideMarkdown ? { handoffOverrideMarkdown: item.handoffOverrideMarkdown } : {}),
      savedAt: saved.get(item.id) ?? now
    }));
}

/** Back into the queue: fresh enough, well formed, and never the same id twice. */
export function fromStoredTexts(raw: unknown, now: number): QueuedPrompt[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: QueuedPrompt[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const { savedAt, fileMarks: kept, ...item } = entry as StoredText;
    const fileMarks = coerceFileMarks(kept);
    // Marks that cannot be read would be missing from the message, so it does not go out alone.
    if (!fileMarks || typeof item.text !== "string" || !(item.text || fileMarks.length)) continue;
    if (!isText(item.id) || !isText(item.agent) || !isText(item.threadId)) continue;
    if (typeof savedAt !== "number" || now - savedAt > QUEUED_TEXT_MAX_AGE_MS || savedAt > now + 60_000) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(fileMarks.length ? { ...item, fileMarks } : item);
    if (out.length >= QUEUED_TEXT_MAX_ITEMS) break;
  }
  return out;
}

/** When each stored follow-up was first queued, so saving again does not make an old one young. */
export function loadQueuedTexts(storage: StorageLike | undefined, now = Date.now()): { items: QueuedPrompt[]; savedAt: Map<string, number> } {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "null");
    const items = fromStoredTexts(parsed, now);
    const savedAt = new Map<string, number>();
    for (const entry of Array.isArray(parsed) ? parsed : []) {
      if (entry && typeof entry.id === "string" && typeof entry.savedAt === "number") savedAt.set(entry.id, entry.savedAt);
    }
    return { items, savedAt };
  } catch {
    return { items: [], savedAt: new Map() };
  }
}

export function saveQueuedTexts(storage: StorageLike | undefined, queue: readonly QueuedPrompt[], savedAt: Map<string, number>, now = Date.now()): void {
  try {
    const stored = toStoredTexts(queue, now, savedAt);
    savedAt.clear();
    for (const item of stored) savedAt.set(item.id, item.savedAt);
    if (stored.length === 0) storage?.removeItem(STORAGE_KEY);
    else storage?.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // The queue keeps working in the page when browser storage is unavailable.
  }
}
