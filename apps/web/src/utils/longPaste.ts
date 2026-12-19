/**
 * A long paste may become a file (iPhone audit F61 A, decisions D3 and D4).
 *
 * The words always land in the field first, editable. From 2,000 characters or 25 lines the tray
 * offers "Attach as file"; it is never automatic. The words leave the draft only once the file's
 * tile is ready, and Undo puts them back. A single link is never offered: a public link has its
 * own tile (ADR 0064 §6).
 */

const LONG_PASTE_CHARS = 2000;
const LONG_PASTE_LINES = 25;

export interface LongPaste {
  /** Where the pasted words start in the draft they were pasted into. */
  start: number;
  text: string;
}

function lineCount(text: string): number {
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) lines += 1;
  return lines;
}

export function isLongPaste(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return false;
  return text.length >= LONG_PASTE_CHARS || lineCount(text) >= LONG_PASTE_LINES;
}

/** The span one edit put in, when that span is long enough to offer as a file; else null. */
export function longPasteOffer(before: string, after: string): LongPaste | null {
  if (after.length - before.length < 1) return null;
  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
    endBefore -= 1;
    endAfter -= 1;
  }
  // Only an insertion: a replaced selection keeps its words where they were.
  if (endBefore !== start) return null;
  const text = after.slice(start, endAfter);
  return isLongPaste(text) ? { start, text } : null;
}

/** The draft without the pasted words, or null when he changed them since (then nothing moves). */
export function removePastedSpan(draft: string, paste: LongPaste): { text: string; start: number } | null {
  if (draft.slice(paste.start, paste.start + paste.text.length) === paste.text) {
    return { text: draft.slice(0, paste.start) + draft.slice(paste.start + paste.text.length), start: paste.start };
  }
  const at = draft.indexOf(paste.text);
  if (at < 0 || draft.indexOf(paste.text, at + 1) >= 0) return null;
  return { text: draft.slice(0, at) + draft.slice(at + paste.text.length), start: at };
}

/** Undo: the words go back where they were, or at the end when the draft got shorter since. */
export function restorePastedSpan(draft: string, paste: LongPaste): string {
  const at = Math.min(Math.max(0, paste.start), draft.length);
  return draft.slice(0, at) + paste.text + draft.slice(at);
}

/** The file's name: plain, numbered, never from the words themselves. */
export function pastedTextFilename(n: number): string {
  return n <= 1 ? "Pasted text.txt" : `Pasted text ${n}.txt`;
}
