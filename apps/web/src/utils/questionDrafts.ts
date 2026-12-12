import { useCallback, useSyncExternalStore } from "react";

export interface QuestionDraft {
  selected: Record<string, string[]>;
  customText: Record<string, string>;
  /** Restore the active screen when an optimistic receipt rolls back or the tab reloads. */
  position?: { questionId: string; screen: "question" | "edit" | "review" };
}

const STORAGE_KEY = "luka-hub-question-drafts-v1";
const EMPTY_DRAFT: QuestionDraft = { selected: {}, customText: {} };

const listeners = new Set<() => void>();
let cache: Record<string, QuestionDraft> | null = null;

function notify() {
  for (const l of listeners) l();
}

function readFromStorage(): Record<string, QuestionDraft> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.sessionStorage?.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, QuestionDraft>;
  } catch {
    return {};
  }
}

function ensureLoaded(): Record<string, QuestionDraft> {
  if (!cache) cache = readFromStorage();
  return cache;
}

function persist(next: Record<string, QuestionDraft>): void {
  cache = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Returns the cached in-progress draft answers for a question message ID. */
export function getQuestionDraft(messageId: string): QuestionDraft {
  if (!messageId) return EMPTY_DRAFT;
  return ensureLoaded()[messageId] ?? EMPTY_DRAFT;
}

/** Updates one message's question draft and persists it across switches/reloads in this tab. */
export function setQuestionDraft(
  messageId: string,
  updater: (cur: QuestionDraft) => QuestionDraft
): void {
  if (!messageId) return;
  const store = ensureLoaded();
  const cur = store[messageId] ?? EMPTY_DRAFT;
  const next = updater(cur);
  const hasAny = next.position ||
    Object.values(next.selected).some((v) => v.length > 0) ||
    Object.values(next.customText).some((v) => v.length > 0);
  if (!hasAny) {
    if (!(messageId in store)) return;
    const copy = { ...store };
    delete copy[messageId];
    persist(copy);
    return;
  }
  persist({ ...store, [messageId]: next });
}

/** Clears saved draft selections after a message's questions are submitted. */
export function clearQuestionDraft(messageId: string): void {
  if (!messageId) return;
  const store = ensureLoaded();
  if (!(messageId in store)) return;
  const copy = { ...store };
  delete copy[messageId];
  persist(copy);
}

/** Moves a draft from a temporary local ID to a persisted server UUID without losing input. */
export function migrateQuestionDraft(oldMessageId: string, newMessageId: string): void {
  if (!oldMessageId || !newMessageId || oldMessageId === newMessageId) return;
  const store = ensureLoaded();
  const draft = store[oldMessageId];
  if (!draft) return;
  const copy = { ...store };
  if (!copy[newMessageId]) {
    copy[newMessageId] = draft;
  }
  delete copy[oldMessageId];
  persist(copy);
}

/** React hook binding a component to one message's persistent question draft. */
export function useQuestionDraft(
  messageId: string
): [
  QuestionDraft,
  (updater: (cur: QuestionDraft) => QuestionDraft) => void,
  () => void
] {
  const draft = useSyncExternalStore(
    subscribe,
    () => getQuestionDraft(messageId),
    () => EMPTY_DRAFT
  );
  const update = useCallback(
    (updater: (cur: QuestionDraft) => QuestionDraft) => setQuestionDraft(messageId, updater),
    [messageId]
  );
  const clear = useCallback(() => clearQuestionDraft(messageId), [messageId]);
  return [draft, update, clear];
}

/** Clears in-memory and sessionStorage draft cache (for deterministic unit tests). */
export function resetQuestionDraftsForTest(): void {
  cache = {};
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  notify();
}
