import { Check, Copy, Download, FolderOpen, Monitor, MoreHorizontal, Smartphone, Trash2, X } from "lucide-react";
import { type ElementType, Fragment, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { fetchOutputText, getOutputContentUrl, outputAvailable } from "../api.ts";
import type { RunOutputRecord } from "../types.ts";
import { copyToClipboard } from "../utils/format.ts";
import {
  MAX_PREFETCH_OUTPUT_BYTES,
  copyOutputToClipboard,
  isTextCopyableOutput
} from "../utils/outputCopy.ts";
import { Markdown } from "./Markdown.tsx";
import { Menu, MenuItem, MenuSeparator } from "./calm/Menu.tsx";
import { outputPath, outputSubtitle } from "../utils/fileScope.ts";

export interface OutputReading {
  initialMode?: "rendered" | "raw";
  initialScrollTop?: number;
  onStateChange?: (state: { mode: "rendered" | "raw"; scrollTop: number }) => void;
}

/** A saved text on its page. The file next to the open one shows its start this way too. */
export function ReportText({ output, text, raw, loading }: { output: RunOutputRecord; text: string | null; raw?: boolean; loading?: boolean }) {
  return (
    <div className="min-h-full bg-surface-raised px-4 py-4 sm:mx-auto sm:min-h-0 sm:max-w-3xl sm:rounded-lg sm:p-6 sm:hairline">
      {text === null ? loading && <p className="text-ui text-fg-3">Loading report…</p> : output.filename.toLowerCase().endsWith(".md") && !raw ? (
        <div className="break-words">
          <Markdown>{text}</Markdown>
        </div>
      ) : (
        <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-meta leading-relaxed text-fg">
          {text}
        </pre>
      )}
    </div>
  );
}

/**
 * One open file: its title line, its actions and what is in it. The dialog of the old preview and
 * the stage (ADR 0082 slice 06) both draw it, and only they know how it is framed and closed.
 */
export function OutputView({
  output,
  onClose,
  onDelete,
  menuRoot,
  Title = "h2",
  Close = Fragment,
  nav,
  escape,
  body,
  frame,
  lead,
  picture,
  initialMode = "rendered",
  initialScrollTop = 0,
  onStateChange
}: OutputReading & {
  output: RunOutputRecord;
  onClose: () => void;
  onDelete?: (id: string) => Promise<void>;
  menuRoot?: HTMLElement | null;
  Title?: ElementType;
  /** Wraps the close button, for a frame that closes itself. Without it the button calls `onClose`. */
  Close?: ElementType;
  /** The way to the other files, at the end of the file line. */
  nav?: ReactNode;
  /** Takes Escape when something in here is open, and says so. */
  escape: RefObject<(() => boolean) | null>;
  /** What the frame adds to the part that scrolls. */
  body?: { ref?: RefObject<HTMLDivElement | null>; label: string; className: string };
  /** Draws the part that scrolls itself, pictures and pages included. It gets the rest: a text, a download, an error. */
  frame?: (words: ReactNode) => ReactNode;
  /** The first actions of this file. Copy and Download then make room and go under More. */
  lead?: ReactNode;
  /** Draws the picture in the part that scrolls. */
  picture?: ReactNode;
}) {
  // Text is kept with the id it was read for: another file's text is never shown or copied.
  const [text, setText] = useState<{ id: string; text: string } | null>(null);
  const textContent = text?.id === output.id ? text.text : null;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [mdMode, setMdMode] = useState<"rendered" | "raw">(initialMode);
  const ownBody = useRef<HTMLDivElement>(null);
  const bodyScrollRef = body?.ref ?? ownBody;
  const restoredScroll = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showPath, setShowPath] = useState(false);
  // Delete lives under More and asks about this exact file at the bottom, away from Close (ADR 0075 F71).
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownId = useRef<string | null>(null);
  shownId.current = output.id;
  const moreRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const askId = useId();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (confirmDelete) cancelRef.current?.focus();
  }, [confirmDelete]);

  useEffect(() => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus("idle");
    setConfirmDelete(false);
    setDeleteError(null);
    setMenuOpen(false);
    setShowPath(false);
    setViewport("desktop");
    setMdMode(initialMode);
    restoredScroll.current = initialScrollTop <= 0;
    if (bodyScrollRef.current) bodyScrollRef.current.scrollTop = 0;
  }, [output.id]);

  // A new version of the open file is read again, and until it is there the last one stays.
  useEffect(() => {
    let cancelled = false;
    if (output.kind === "report") {
      setLoading(true);
      setError(null);
      void fetchOutputText(output)
        .then((txt) => {
          if (!cancelled) setText({ id: output.id, text: txt });
        })
        .catch((err) => {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : "Failed to load report");
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else if (isTextCopyableOutput(output) && output.sizeBytes <= MAX_PREFETCH_OUTPUT_BYTES) {
      setLoading(false);
      setError(null);
      void fetchOutputText(output)
        .then((txt) => {
          if (!cancelled) setText({ id: output.id, text: txt });
        })
        .catch(() => {
          // Quietly ignore prefetch failure; explicit Copy retries on demand.
        });
    } else {
      setLoading(false);
      setError(null);
    }

    return () => {
      cancelled = true;
    };
  }, [output.id, output.version]);

  useEffect(() => {
    if (loading || restoredScroll.current || textContent === null || !bodyScrollRef.current) return;
    restoredScroll.current = true;
    bodyScrollRef.current.scrollTop = initialScrollTop;
  }, [loading, textContent, initialScrollTop]);

  const setReportMode = (next: "rendered" | "raw") => {
    setMdMode(next);
    onStateChange?.({ mode: next, scrollTop: bodyScrollRef.current?.scrollTop ?? initialScrollTop });
  };

  const copyable = isTextCopyableOutput(output);
  async function handleCopy() {
    if (!copyable || copyStatus === "copying") return;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus("copying");
    const id = output.id;
    const result = await copyOutputToClipboard({
      outputId: id,
      cachedText: textContent,
      fetchText: () => fetchOutputText(output),
      copyText: copyToClipboard
    });
    if (shownId.current !== id) return;
    if (result.ok) {
      if (result.text !== undefined) {
        setText({ id, text: result.text });
      }
      setCopyStatus("copied");
      copyTimerRef.current = setTimeout(() => {
        setCopyStatus("idle");
        copyTimerRef.current = null;
      }, 2000);
    } else {
      setCopyStatus("error");
      copyTimerRef.current = setTimeout(() => {
        setCopyStatus("idle");
        copyTimerRef.current = null;
      }, 2500);
    }
  }

  function cancelDelete() {
    if (deleting) return;
    setConfirmDelete(false);
    setDeleteError(null);
    moreRef.current?.focus();
  }

  escape.current = () => {
    // Escape backs out of the question first; the file stays open.
    if (confirmDelete) cancelDelete();
    return confirmDelete;
  };

  async function handleDelete() {
    if (!onDelete || deleting) return;
    const id = output.id;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(id);
      if (shownId.current === id) onClose();
    } catch (err) {
      if (shownId.current === id) setDeleteError(err instanceof Error ? err.message : "The hub could not delete this file.");
    } finally {
      setDeleting(false);
    }
  }

  const subtitle = outputSubtitle(output);
  const fullPath = outputPath(output);
  const contentUrl = getOutputContentUrl(output);
  const isMarkdown = output.filename.toLowerCase().endsWith(".md");

  const download = () => {
    const link = document.createElement("a");
    link.href = contentUrl;
    link.download = output.filename;
    link.click();
  };

  // A text that is still on its way shows the start that the hub saved.
  const start = frame ? output.previewText : null;
  const words = (
    <>
      {error && (
        <div className="m-4 rounded-lg bg-surface-raised px-4 py-3 text-ui text-danger-fg">
          {error}
        </div>
      )}
      {output.kind === "report" && <ReportText output={output} text={textContent ?? start} raw={mdMode === "raw"} loading={loading} />}
      {output.kind === "file" && (
        <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
          <p className="text-ui text-fg-2">
            Binary/custom output ({output.mimeType})
          </p>
          <a href={contentUrl} download={output.filename} className="btn btn-primary btn-sm">
            <Download className="h-3.5 w-3.5" />
            Download {output.filename}
          </a>
        </div>
      )}
    </>
  );

  return (
    <>
      <div className={`${frame ? "file-stage-head " : ""}sticky top-0 z-10 border-b border-hairline bg-surface-overlay px-3.5 py-2.5 sm:px-5 sm:py-3`}>
        {/* Read in order: title, file line, path, then the actions. Close is always last and
            never moves; nothing beside it grows (ADR 0075 F71). */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 sm:gap-x-3">
          <Title className="col-start-1 row-start-1 min-w-0 truncate text-title font-semibold text-fg">
            {output.title}
          </Title>
          <p data-craft="output-subtitle" title={subtitle} className={`${nav ? "col-start-1" : "col-span-2"} row-start-2 mt-0.5 truncate text-caption text-fg-3`}>
            {subtitle}
          </p>
          {nav}
          {showPath && (
            <p data-craft="output-path" data-selectable="" className="col-span-2 row-start-3 mt-1.5 flex select-text items-start gap-1.5 break-all font-mono text-caption leading-relaxed text-fg-2">
              <FolderOpen aria-hidden className="mt-[2px] h-3.5 w-3.5 shrink-0 text-fg-3" />
              <span>{fullPath}</span>
            </p>
          )}
          <div className="col-start-2 row-start-1 flex shrink-0 items-center justify-end gap-1">
            {output.kind === "report" && isMarkdown && (
              <div className="segmented mr-1 inline-flex">
                <button
                  type="button"
                  data-active={mdMode === "rendered" ? "true" : undefined}
                  onClick={() => setReportMode("rendered")}
                  className="hit-44 px-2 text-meta"
                >
                  Read
                </button>
                <button
                  type="button"
                  data-active={mdMode === "raw" ? "true" : undefined}
                  onClick={() => setReportMode("raw")}
                  className="hit-44 px-2 text-meta"
                >
                  Raw
                </button>
              </div>
            )}

            {output.kind === "mockup" && (
              <div className="segmented mr-1 hidden sm:inline-flex">
                <button
                  type="button"
                  data-active={viewport === "desktop" ? "true" : undefined}
                  onClick={() => setViewport("desktop")}
                  title="Desktop width"
                >
                  <Monitor className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  data-active={viewport === "mobile" ? "true" : undefined}
                  onClick={() => setViewport("mobile")}
                  title="Mobile width (390px)"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {lead}

            {copyable && !lead && (
              <button
                type="button"
                disabled={copyStatus === "copying"}
                onClick={() => void handleCopy()}
                className="btn btn-ghost btn-sm hit-44 min-h-[44px] sm:min-h-0"
                aria-label={
                  copyStatus === "copied"
                    ? `Copied ${output.filename}`
                    : copyStatus === "error"
                      ? `Copy failed for ${output.filename}`
                      : `Copy ${output.filename}`
                }
                title={
                  copyStatus === "copied"
                    ? "Copied to clipboard"
                    : copyStatus === "error"
                      ? "Copy failed"
                      : "Copy file contents"
                }
              >
                {copyStatus === "copied" ? (
                  <Check className="h-3.5 w-3.5 text-success-fg" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>
                  {copyStatus === "copied"
                    ? "Copied"
                    : copyStatus === "error"
                      ? "Copy failed"
                      : "Copy"}
                </span>
              </button>
            )}

            {!lead && <a
              href={contentUrl}
              download={output.filename}
              className="btn btn-ghost btn-sm hit-44"
              aria-label={`Download ${output.filename}`}
              title="Download"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Download</span>
            </a>}

            <Menu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              label={`More for ${output.filename}`}
              align="end"
              width="w-[240px]"
              container={menuRoot}
              trigger={
                <button
                  ref={moreRef}
                  type="button"
                  data-craft="output-more"
                  aria-label={lead && copyStatus === "copied" ? `Copied ${output.filename}` : lead && copyStatus === "error" ? `Copy failed for ${output.filename}` : `More for ${output.filename}`}
                  title="More"
                  className="btn-icon btn-icon-sm hit-44"
                >
                  {lead && copyStatus === "copied" ? <Check className="h-4 w-4 text-success-fg" /> : lead && copyStatus === "error" ? <X className="h-4 w-4 text-danger-fg" /> : <MoreHorizontal className="h-4 w-4" />}
                </button>
              }
            >
              {lead && copyable && <MenuItem onSelect={() => void handleCopy()}>Copy</MenuItem>}
              {lead && <MenuItem onSelect={download}>Download</MenuItem>}
              <MenuItem onSelect={() => setShowPath((v) => !v)}>
                {showPath ? "Hide full path" : "Show full path"}
              </MenuItem>
              {onDelete && (
                <>
                  <MenuSeparator />
                  <MenuItem aria-label={`Delete ${output.filename}…`} onSelect={() => setConfirmDelete(true)}>
                    <span className="flex items-center gap-2 text-danger-fg">
                      <Trash2 aria-hidden className="h-4 w-4 shrink-0" />
                      Delete…
                    </span>
                  </MenuItem>
                </>
              )}
            </Menu>

            <Close>
              <button type="button" onClick={Close === Fragment ? onClose : undefined} aria-label="Close preview" title="Close" className="btn-icon btn-icon-sm hit-44">
                <X className="h-4 w-4" />
              </button>
            </Close>
          </div>
        </div>
      </div>

      {frame ? frame(words) : <div
        ref={bodyScrollRef}
        onScroll={(e) => onStateChange?.({ mode: mdMode, scrollTop: e.currentTarget.scrollTop })}
        tabIndex={body ? 0 : undefined}
        role={body ? "group" : undefined}
        aria-label={body?.label}
        className={`flex-1 overflow-auto ${body?.className ?? "bg-surface-canvas sm:p-6"}`}
      >
        {output.kind === "image" && (picture ?? <div className="flex h-full items-center justify-center p-4 sm:p-0">
            <img
              key={output.id}
              onError={() => void outputAvailable(output.id)}
              src={contentUrl}
              alt={output.title}
              className="max-h-full max-w-full rounded-lg object-contain shadow-[var(--shadow-soft)]"
            />
          </div>)}

        {output.kind === "mockup" && (
          <div className="flex h-full justify-center p-3 sm:p-0">
            <iframe
              key={output.id}
              title={output.title}
              src={contentUrl}
              sandbox="allow-scripts"
              className={`h-full rounded-lg bg-white shadow-[var(--shadow-soft)] transition-[width] duration-[var(--dur-select)] ease-[var(--ease-out)] ${
                viewport === "mobile" ? "w-[390px] max-w-full" : "w-full"
              }`}
            />
          </div>
        )}
        {words}
      </div>}

      {confirmDelete && (
        <div
          role="group"
          aria-labelledby={`${askId}-ask`}
          aria-describedby={`${askId}-why`}
          data-craft="output-delete-confirm"
          className="shrink-0 border-t border-hairline bg-surface-overlay px-3.5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:flex sm:items-center sm:gap-4 sm:px-5 sm:py-3"
        >
          <div className="min-w-0 sm:flex-1">
            <p id={`${askId}-ask`} className="break-all text-ui font-semibold text-fg">
              {`Delete ${output.filename}?`}
            </p>
            <p id={`${askId}-why`} role={deleteError ? "alert" : undefined} className={`mt-0.5 text-meta ${deleteError ? "text-danger-fg" : "text-fg-3"}`}>
              {deleteError ?? "The hub removes it from this run's folder. This can't be undone."}
            </p>
          </div>
          <div className="mt-3 flex gap-2 sm:mt-0 sm:shrink-0">
            <button
              ref={cancelRef}
              type="button"
              disabled={deleting}
              onClick={cancelDelete}
              className="btn btn-sm min-h-[44px] flex-1 bg-surface-raised text-fg hairline sm:min-h-0 sm:flex-none"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleDelete()}
              className="btn btn-danger-solid btn-sm min-h-[44px] flex-1 sm:min-h-0 sm:flex-none"
            >
              {deleting ? "Deleting…" : "Delete"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
