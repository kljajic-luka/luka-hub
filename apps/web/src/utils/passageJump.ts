/**
 * The jump at the end of a message search (ADR 0075 F29): inside the opened message, the block
 * that says the searched words, marked until Luka touches or types. No motion: the mark is there
 * or it is not, so it never competes with reading.
 */
import { foldText } from "./localSearch.ts";

const BLOCKS = "p, li, pre, blockquote, h1, h2, h3, h4, h5, h6, td, th";
const MARK = "searchHit";

function hasWordStart(text: string, term: string): boolean {
  for (let i = text.indexOf(term); i !== -1; i = text.indexOf(term, i + 1)) {
    if (i === 0 || !/[\p{L}\p{N}]/u.test(text[i - 1]!)) return true;
  }
  return false;
}

/** The innermost block with the most searched words; else the message's text, or the message. */
export function findPassage(message: HTMLElement, terms: readonly string[]): HTMLElement {
  let best: HTMLElement = message.querySelector<HTMLElement>("[data-message-text]") ?? message;
  let found = 0;
  for (const block of message.querySelectorAll<HTMLElement>(BLOCKS)) {
    if (block.querySelector(BLOCKS)) continue;
    const text = foldText(block.textContent ?? "");
    const n = terms.filter((t) => hasWordStart(text, t)).length;
    if (n > found) {
      best = block;
      found = n;
      if (n === terms.length) break;
    }
  }
  return best;
}

let clearMark: (() => void) | null = null;

/** Marks one passage; the next tap, key or mark clears it. */
export function markPassage(block: HTMLElement) {
  clearMark?.();
  block.dataset[MARK] = "true";
  const clear = () => {
    delete block.dataset[MARK];
    window.removeEventListener("pointerdown", clear, true);
    window.removeEventListener("keydown", clear, true);
    if (clearMark === clear) clearMark = null;
  };
  clearMark = clear;
  window.addEventListener("pointerdown", clear, true);
  window.addEventListener("keydown", clear, true);
}
