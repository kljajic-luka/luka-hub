import { useEffect, useRef, useState } from "react";

/**
 * The streamed-text word buffer (ADR 0048 C2, report 5.3 "Streaming mechanics"), modelled on
 * the AI SDK's `smoothStream`: text is released in whole words, at most once per animation
 * frame, at about one word per 10 ms, and faster when the buffer grows so the screen never
 * falls more than ~a quarter second behind the model. A hidden tab gets everything at once.
 */

/** ~One word (6 chars with its space) per 10 ms. */
export const BASE_CHARS_PER_MS = 0.6;
/** A backlog drains within about this long, however big the chunk that arrived. */
export const CATCH_UP_MS = 250;

function nextWordEnd(text: string, from: number): number {
  if (from >= text.length) return text.length;
  // Finish the word we're in, then include the whitespace after it.
  let i = from;
  while (i < text.length && !/\s/.test(text[i]!)) i += 1;
  while (i < text.length && /\s/.test(text[i]!)) i += 1;
  return i;
}

/**
 * How many characters of `target` to show after `dtMs`, given `shown` now. Always lands on a
 * word boundary, except at the very end of the text so far (an unfinished word waits).
 */
export function nextReveal(shown: number, target: string, dtMs: number): number {
  if (shown >= target.length) return target.length;
  const backlog = target.length - shown;
  const budget = Math.max(BASE_CHARS_PER_MS * dtMs, backlog * Math.min(1, dtMs / CATCH_UP_MS), 1);
  let end = shown;
  while (end < target.length && end - shown < budget) {
    const next = nextWordEnd(target, end);
    // The last word may still be growing: hold it until whitespace follows it.
    if (next === target.length && !/\s$/.test(target)) break;
    end = next;
  }
  return end;
}

export function useSmoothText(text: string, streaming: boolean): string {
  // Text already there when the turn mounts (opening a thread mid-run) shows at once.
  const [shown, setShown] = useState(() => text.length);
  const shownRef = useRef(shown);
  const textRef = useRef(text);
  textRef.current = text;

  // A text that doesn't extend what's shown (a new message, an edit) starts over in full.
  const prefixOk = text.length >= shownRef.current;
  const visible = !streaming || !prefixOk ? text.length : shown;

  useEffect(() => {
    if (!streaming) {
      shownRef.current = textRef.current.length;
      return undefined;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const target = textRef.current;
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      const next = hidden ? target.length : nextReveal(shownRef.current, target, now - last);
      last = now;
      if (next !== shownRef.current) {
        shownRef.current = next;
        setShown(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [streaming]);

  return visible >= text.length ? text : text.slice(0, visible);
}
