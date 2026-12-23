import { useSyncExternalStore } from "react";

/**
 * Editing a sent message (ADR 0075 F67). The pencil opens an editor of its own under the
 * message; the composer's draft, its files and its selection are never touched. "Send as new
 * message" adds a message at the end; nothing is forked, rewritten or rewound.
 *
 * Open edits live here, by message id, in this tab's session storage: a thread switch, a long
 * list that unmounts the row, the app in the background or a reload brings the editor back with
 * his words.
 */
export interface SentEdit {
  threadId: string;
  text: string;
  /**
   * The send id of the last try and the exact input it was for (F55's rule): the same words,
   * engine and files try again under the same id, so the hub never adds them twice; any change
   * is a new message with a new id.
   */
  sendId?: string;
  sentFor?: string;
}

const STORAGE_KEY = "luka-hub-sent-edits-v1";
const listeners = new Set<() => void>();
let cache: Record<string, SentEdit> | null = null;

function load(): Record<string, SentEdit> {
  if (cache) return cache;
  cache = {};
  if (typeof window === "undefined") return cache;
  try {
    const parsed = JSON.parse(window.sessionStorage?.getItem(STORAGE_KEY) ?? "null") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) cache = parsed as Record<string, SentEdit>;
  } catch {
    // A broken entry starts empty.
  }
  return cache;
}

function persist(next: Record<string, SentEdit>): void {
  cache = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Private mode or a full store: the edit still lives in memory.
    }
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSentEdit(messageId: string): SentEdit | null {
  return load()[messageId] ?? null;
}

/** Opens the editor with the sent words. An edit already open keeps what he typed. */
export function openSentEdit(messageId: string, threadId: string, text: string): void {
  if (!messageId || load()[messageId]) return;
  persist({ ...load(), [messageId]: { threadId, text } });
}

export function setSentEditText(messageId: string, text: string): void {
  const cur = load()[messageId];
  if (!cur || cur.text === text) return;
  persist({ ...load(), [messageId]: { ...cur, text } });
}

/** Cancel, or the new message was taken. */
export function closeSentEdit(messageId: string): void {
  if (!(messageId in load())) return;
  const next = { ...load() };
  delete next[messageId];
  persist(next);
}

/** What exactly goes out: the words, the engine and the files in their order. */
export function sentEditSignature(input: { text: string; engine: string; fileIds: readonly string[]; marks?: string }): string {
  return JSON.stringify([input.text, input.engine, input.fileIds, ...(input.marks ? [input.marks] : [])]);
}

/**
 * The id this send goes out under. The same input as the last try keeps its id, so a send whose
 * answer was lost is not added twice; other input gets a new one. The edit remembers both.
 */
export function sentEditSendId(messageId: string, signature: string, mint: () => string): string {
  const cur = load()[messageId];
  if (cur?.sendId && cur.sentFor === signature) return cur.sendId;
  const sendId = mint();
  if (cur) persist({ ...load(), [messageId]: { ...cur, sendId, sentFor: signature } });
  return sendId;
}

export function useSentEdit(messageId: string): SentEdit | null {
  return useSyncExternalStore(subscribe, () => getSentEdit(messageId), () => null);
}

/** Forgets every open edit (unit tests only). */
export function resetSentEditsForTest(): void {
  cache = {};
  try {
    window.sessionStorage?.removeItem(STORAGE_KEY);
  } catch {
    // No window in the test.
  }
}
