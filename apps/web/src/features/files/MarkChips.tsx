import { fileMarkLabel, type FileMark } from "@luka-ai-hub/core/fileMarks";
import { Check, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { getOutputStillUrl } from "../../shared/api/outputs.ts";
import type { Marks } from "./marks.ts";

/** The version he marked, small. One that is gone leaves its place to the sign. */
function Small({ mark }: { mark: FileMark }) {
  const [gone, setGone] = useState(false);
  const url = getOutputStillUrl({ id: mark.id, version: mark.version, kind: "image", mimeType: "", still: true });
  return (
    <span aria-hidden className="mark-small">
      {!gone && url && <img src={url} alt="" loading="lazy" style={mark.kind === "pin" ? { objectPosition: `${mark.x}% ${mark.y}%` } : undefined} onError={() => setGone(true)} />}
      <span className="mark-sign">{mark.kind === "pin" ? mark.n : <Check className="h-2.5 w-2.5" strokeWidth={3} />}</span>
    </span>
  );
}

/** What goes along with the next message, or went along with a sent one (ADR 0082 slice 08). */
export function MarkChips({ marks, placement, onOpen, onRemove }: {
  marks: Marks;
  /** In the message box, above the native one, or under his sent words. */
  placement: "card" | "dock" | "sent";
  onOpen?: (mark: FileMark) => void;
  onRemove?: (mark: FileMark) => void;
}) {
  const row = useRef<HTMLUListElement>(null);
  const count = marks.length;
  const before = useRef(count);
  // One that was just added is at the end of the row, and he has to see that it is there.
  useLayoutEffect(() => {
    if (count > before.current) row.current?.scrollTo({ left: row.current.scrollWidth });
    before.current = count;
  }, [count]);
  if (count === 0) return null;
  return (
    <ul ref={row} className="mark-chips" data-placement={placement} data-craft="mark-chips" aria-label={placement === "sent" ? "Marked files" : "Goes along with your message"}>
      {marks.map((mark) => {
        const label = fileMarkLabel(mark);
        const note = mark.kind === "pin" ? mark.note.trim() : "";
        const words = (
          <>
            <Small mark={mark} />
            <span className="mark-words"><span className="mark-label">{label}</span>{note && <span className="mark-note">{note}</span>}</span>
          </>
        );
        return (
          <li key={mark.kind === "pin" ? mark.n : "pick"} className="mark-chip">
            {onOpen ? <button type="button" onClick={() => onOpen(mark)} title={note || label} className="mark-open press">{words}</button> : <span title={note || label} className="mark-open">{words}</span>}
            {onRemove && (
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => onRemove(mark)} aria-label={`Take off: ${label}`} title="Take off" className="btn-icon btn-icon-sm hit-44">
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
