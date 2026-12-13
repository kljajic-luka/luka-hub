import { formatPageRange, parsePageRange } from "@luka-ai-hub/core/attachments";
import { useEffect, useId, useRef, useState } from "react";
import { PAGE_BUTTONS_MAX, readPagesInput, togglePage } from "../../utils/attachmentPages.ts";

const TYPING_PAUSE_MS = 500;

/**
 * Picks pages of a document. Empty means all of them, so there is one thing to learn: tap the
 * pages that matter, or type them. Every change goes straight into the draft and the preview.
 */
export function DocumentPagePicker({
  pageCount,
  picked,
  emptyPages,
  filename,
  onPick
}: {
  pageCount: number;
  picked: readonly number[] | null;
  emptyPages?: string;
  filename: string;
  onPick: (pages: number[] | null) => void;
}) {
  const id = useId();
  const pickedText = formatPageRange(picked ?? []);
  const [text, setText] = useState(pickedText);
  const [error, setError] = useState<string | null>(null);
  const typing = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  // Another device, a page button or "All pages" changed the choice. His typing is left alone.
  useEffect(() => {
    if (typing.current) return;
    setText(pickedText);
    setError(null);
  }, [pickedText]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const pick = (pages: number[] | null) => {
    window.clearTimeout(timer.current);
    typing.current = false;
    setError(null);
    setText(formatPageRange(pages ?? []));
    if (formatPageRange(pages ?? []) !== pickedText) onPick(pages);
  };
  /** `settled`: he is done typing, so the text is tidied up too. */
  const commit = (value: string, settled: boolean) => {
    const read = readPagesInput(value, pageCount);
    if (!read.ok) return setError(read.message);
    if (settled) return pick(read.pages);
    setError(null);
    if (formatPageRange(read.pages ?? []) !== pickedText) onPick(read.pages);
  };

  const empty = new Set(emptyPages ? parsePageRange(emptyPages) : []);
  const chosen = new Set(picked ?? []);
  return (
    <div data-page-picker className="att-pages">
      <div className="att-pages-row">
        <label htmlFor={id} className="text-meta font-medium text-fg">
          Pages
        </label>
        <input
          id={id}
          type="text"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          maxLength={120}
          placeholder={`All ${pageCount}`}
          value={text}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => {
            const { value } = e.target;
            typing.current = true;
            setText(value);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => commit(value, false), TYPING_PAUSE_MS);
          }}
          onFocus={(e) => {
            // A tap puts the cursor wherever it lands. Typing should replace the choice, not garble it.
            const input = e.currentTarget;
            window.setTimeout(() => {
              if (document.activeElement === input && !typing.current) input.setSelectionRange(0, input.value.length);
            }, 50);
          }}
          onBlur={() => {
            if (typing.current) commit(text, true);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            commit(text, true);
            e.currentTarget.blur();
          }}
          className="field att-pages-input"
        />
        <button
          type="button"
          data-all-pages
          disabled={!picked}
          onClick={() => pick(null)}
          className="btn btn-ghost btn-sm hit-44 shrink-0"
        >
          All pages
        </button>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-caption text-danger-fg">
          {error}
        </p>
      )}
      {pageCount <= PAGE_BUTTONS_MAX && (
        <div role="group" aria-label={`Pages of ${filename}`} className="att-page-buttons thin-scroll">
          {Array.from({ length: pageCount }, (_, i) => i + 1).map((page) => (
            <button
              key={page}
              type="button"
              data-page={page}
              data-empty={empty.has(page) || undefined}
              aria-pressed={chosen.has(page)}
              aria-label={`Page ${page}${empty.has(page) ? ", no readable text" : ""}`}
              onClick={() => pick(togglePage(picked, page, pageCount))}
              className="att-page"
            >
              {page}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
