import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { TidyStream } from "../../utils/promptTidy.ts";

/**
 * The box while Tidy up streams (ADR 0061 decision 5). It lies exactly over the message
 * field, which stays mounted, focused and unchanged underneath: the draft is Luka's text
 * until the stream ends, so Esc, a failure or a reload lose nothing, and the keyboard stays
 * up on a phone. The cleaned words stand in full colour; his own words the stream has not
 * reached yet stay dimmed after them, so the box keeps its size until the last word.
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
  className
}: {
  stream: TidyStream;
  original: string;
  whole: boolean;
  /** Where the field was scrolled to at the press, so the first frame does not jump. */
  scrollTop: number;
  className?: string;
}) {
  const snap = useSyncExternalStore(stream.subscribe, stream.get, stream.get);
  const settled = whole ? "" : snap.settled;
  const pending = whole ? original : snap.pending;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const frontRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = scrollTop;
    // Only at the press: the caller keys this component by it.
  }, []);

  // A long prompt scrolls: keep the place where the words arrive in view.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const front = frontRef.current;
    if (!box || !front || !settled || box.scrollHeight <= box.clientHeight + 1) return;
    const want = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, front.offsetTop - box.clientHeight * 0.6));
    if (Math.abs(box.scrollTop - want) > 1) box.scrollTop = want;
  }, [settled]);

  const fresh = whole ? [] : snap.fresh;
  const stable = fresh.length > 0 ? settled.slice(0, fresh[0]) : settled;

  return (
    <div ref={boxRef} aria-hidden data-tidy-stream className={`tidy-stream ${className ?? ""}`}>
      <span>{stable}</span>
      {fresh.map((from, i) => (
        <span key={from} className="tidy-fresh">
          {settled.slice(from, fresh[i + 1] ?? settled.length)}
        </span>
      ))}
      <span ref={frontRef} />
      <span className="tidy-pending">{pending}</span>
    </div>
  );
}
