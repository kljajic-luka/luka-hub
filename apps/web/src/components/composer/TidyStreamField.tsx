import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { TidyStream } from "../../utils/promptTidy.ts";

/**
 * The box while Tidy up streams (ADR 0061 decision 5). It lies exactly over the message
 * field, which stays mounted, focused and unchanged underneath: the draft is Luka's text
 * until the stream ends, so Esc, a failure or a reload lose nothing, and the keyboard stays
 * up on a phone. The cleaned words stand in full colour; his own words the stream has not
 * reached yet stay dimmed after them, so the box keeps its size until the last word.
 *
 * The box grows only when the cleaned words themselves need another line (a paragraph break
 * the model added, for example), one line at a time and as the words reach it, the way it
 * grows while he types. His dimmed words may run past the bottom edge for a moment; they
 * never push the box.
 *
 * Only this component listens to the stream, at most once a frame; the app does not render
 * while words arrive. `whole` (Reduce Motion) shows his dimmed text and nothing else: the
 * tidied text then lands in one step.
 */
export function TidyStreamField({
  stream,
  original,
  whole,
  scrollTop,
  limit,
  onNeedHeight,
  className
}: {
  stream: TidyStream;
  original: string;
  whole: boolean;
  /** Where the field was scrolled to at the press, so the first frame does not jump. */
  scrollTop: number;
  /** The tallest the field may get (px); past it the words scroll inside. */
  limit: number;
  /** The cleaned words need a box this tall (px, never over `limit`). */
  onNeedHeight?: (height: number) => void;
  className?: string;
}) {
  const snap = useSyncExternalStore(stream.subscribe, stream.get, stream.get);
  const settled = whole ? "" : snap.settled;
  const pending = whole ? original : snap.pending;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const settledRef = useRef<HTMLSpanElement | null>(null);
  const metricsRef = useRef<{ top: number; bottom: number; line: number } | null>(null);
  const askedRef = useRef(0);

  useLayoutEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = scrollTop;
    // Only at the press: the caller keys this component by it.
  }, []);

  // The line the words have reached stays in view: the box grows for it while it may, and a
  // box at its limit scrolls with it, the last cleaned line on the bottom edge as when typing.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const wrap = settledRef.current;
    if (!box || !wrap || !settled) return;
    if (!metricsRef.current) {
      const cs = getComputedStyle(box);
      metricsRef.current = { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0, line: parseFloat(cs.lineHeight) || 0 };
    }
    const m = metricsRef.current;
    const last = lastInkRect(wrap);
    if (!last || !m.line) return;
    const frame = box.getBoundingClientRect();
    // The glyph box sits in the middle of its line: the line's own bottom, in whole lines.
    const lineBottom = last.top + last.height / 2 + m.line / 2 - frame.top + box.scrollTop;
    const lines = Math.max(1, Math.round((lineBottom - m.top) / m.line));
    const need = m.top + lines * m.line + m.bottom;
    const grown = Math.max(frame.height, Math.min(need, limit || need));
    if (grown > frame.height + 0.5 && grown > askedRef.current + 0.5) {
      askedRef.current = grown;
      onNeedHeight?.(grown);
    }
    // The box is `grown` tall by the next paint: scroll for that height.
    const want = Math.max(0, Math.min(box.scrollHeight - grown, need - grown));
    if (Math.abs(box.scrollTop - want) > 0.5) box.scrollTop = want;
  }, [settled]);

  const fresh = whole ? [] : snap.fresh;
  const stable = fresh.length > 0 ? settled.slice(0, fresh[0]) : settled;

  return (
    <div ref={boxRef} aria-hidden data-tidy-stream className={`tidy-stream ${className ?? ""}`}>
      <span ref={settledRef}>
        <span>{stable}</span>
        {fresh.map((from, i) => (
          <span key={from} className="tidy-fresh">
            {settled.slice(from, fresh[i + 1] ?? settled.length)}
          </span>
        ))}
      </span>
      <span className="tidy-pending">{pending}</span>
    </div>
  );
}

/** Where the last visible character of the cleaned words is drawn. */
function lastInkRect(wrap: HTMLElement): DOMRect | null {
  for (let i = wrap.children.length - 1; i >= 0; i -= 1) {
    const node = wrap.children[i]?.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) continue;
    const data = (node as Text).data;
    let at = data.length - 1;
    while (at >= 0 && /\s/.test(data[at] ?? "")) at -= 1;
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    const rects = range.getClientRects();
    return rects.length > 0 ? (rects[rects.length - 1] ?? null) : null;
  }
  return null;
}
