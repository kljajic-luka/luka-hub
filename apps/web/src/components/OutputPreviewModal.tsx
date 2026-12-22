import { useNativeSheet } from "../hooks/useNativeSheet.ts";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Copy, Download, FolderOpen, Monitor, MoreHorizontal, Smartphone, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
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

interface OutputPreviewModalProps {
  output: RunOutputRecord | null;
  onClose: () => void;
  collection?: { label: string; list: ReactNode; back: () => void; trigger: HTMLButtonElement | null };
  onDelete?: (id: string) => Promise<void>;
  initialMode?: "rendered" | "raw";
  initialScrollTop?: number;
  onStateChange?: (state: { mode: "rendered" | "raw"; scrollTop: number }) => void;
  onReturnFocus?: () => void;
}

export function OutputPreviewModal({
  output,
  onClose,
  onDelete,
  collection,
  initialMode = "rendered",
  initialScrollTop = 0,
  onStateChange,
  onReturnFocus
}: OutputPreviewModalProps) {
  // The iPhone app shows this in its own full-height sheet (ADR 0048 F5).
  const sheetRoot = useNativeSheet(Boolean(output || collection), onClose, { id: "output", detent: "large" });
  // Text is kept with the id it was read for: another file's text is never shown or copied.
  const [text, setText] = useState<{ id: string; text: string } | null>(null);
  const textContent = output && text?.id === output.id ? text.text : null;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [mdMode, setMdMode] = useState<"rendered" | "raw">(initialMode);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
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
  shownId.current = output?.id ?? null;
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

    if (!output) {
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setViewport("desktop");
    setMdMode(initialMode);
    restoredScroll.current = initialScrollTop <= 0;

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
  }, [output]);

  useEffect(() => {
    if (loading || restoredScroll.current || textContent === null || !bodyScrollRef.current) return;
    restoredScroll.current = true;
    bodyScrollRef.current.scrollTop = initialScrollTop;
  }, [loading, textContent, initialScrollTop]);

  const setReportMode = (next: "rendered" | "raw") => {
    setMdMode(next);
    onStateChange?.({ mode: next, scrollTop: bodyScrollRef.current?.scrollTop ?? initialScrollTop });
  };

  if (!output && !collection) return null;

  const copyable = Boolean(output && isTextCopyableOutput(output));
  async function handleCopy() {
    if (!output || !copyable || copyStatus === "copying") return;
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

  async function handleDelete() {
    if (!output || !onDelete || deleting) return;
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

  function shell(preview?: ReactNode) {
    return (
      <Dialog.Root open onOpenChange={(open) => !open && (output && collection ? collection.back() : onClose())} modal={!sheetRoot}>
        <Dialog.Portal container={sheetRoot ?? undefined}>
          {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />}
          <Dialog.Content
            aria-describedby={undefined}
            data-craft={output ? "output-viewer" : "output-list"}
            onCloseAutoFocus={collection ? e => {
              e.preventDefault();
              collection.trigger?.focus({ preventScroll: true });
            } : onReturnFocus ? e => {
              e.preventDefault();
              onReturnFocus();
            } : undefined}
            onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
            onEscapeKeyDown={(e) => {
              // Escape backs out of the question first; the file stays open.
              if (!confirmDelete) return;
              e.preventDefault();
              cancelDelete();
            }}
            className={
              sheetRoot
                ? "native-sheet-content native-sheet-overlay"
                : !output
                  ? "fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col overflow-hidden rounded-t-xl bg-surface-overlay pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-elevated)] sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[80dvh] sm:max-w-xl sm:rounded-xl"
                  : "anim-dialog fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface-overlay pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-elevated)] sm:inset-8 sm:rounded-xl sm:pt-0 sm:pb-0"
            }
          >
            {collection && (
              <div className={output ? "hidden" : "flex min-h-0 flex-col"}>
                {!output && <Dialog.Title className="sr-only">{collection.label}</Dialog.Title>}
                {collection.list}
              </div>
            )}
            {preview}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  if (!output) return shell();
  const subtitle = outputSubtitle(output);
  const fullPath = outputPath(output);
  const contentUrl = getOutputContentUrl(output);
  const isMarkdown = output.filename.toLowerCase().endsWith(".md");

  return shell(
        <>
          {collection && (
            <button type="button" autoFocus className="btn btn-ghost hit-44 self-start" onClick={collection.back}>
              ‹ Back to files
            </button>
          )}
          <div className="sticky top-0 z-10 border-b border-hairline bg-surface-overlay px-3.5 py-2.5 sm:px-5 sm:py-3">
            {/* Read in order: title, file line, path, then the actions. Close is always last and
                never moves; nothing beside it grows (ADR 0075 F71). */}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 sm:gap-x-3">
              <Dialog.Title className="col-start-1 row-start-1 min-w-0 truncate text-title font-semibold text-fg">
                {output.title}
              </Dialog.Title>
              <p data-craft="output-subtitle" title={subtitle} className="col-span-2 row-start-2 mt-0.5 truncate text-caption text-fg-3">
                {subtitle}
              </p>
              {showPath && (
                <p data-craft="output-path" data-selectable="" className="col-span-2 row-start-3 mt-1.5 flex select-text items-start gap-1.5 break-all font-mono text-caption leading-relaxed text-fg-2">
                  <FolderOpen aria-hidden className="mt-[2px] h-3.5 w-3.5 shrink-0 text-fg-3" />
                  <span>{fullPath}</span>
                </p>
              )}
              <div className="col-start-2 row-start-1 flex shrink-0 items-center gap-1">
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

                {copyable && (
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

                <a
                  href={contentUrl}
                  download={output.filename}
                  className="btn btn-ghost btn-sm hit-44"
                  aria-label={`Download ${output.filename}`}
                  title="Download"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Download</span>
                </a>

                <Menu
                  open={menuOpen}
                  onOpenChange={setMenuOpen}
                  label={`More for ${output.filename}`}
                  align="end"
                  width="w-[240px]"
                  container={sheetRoot}
                  trigger={
                    <button
                      ref={moreRef}
                      type="button"
                      data-craft="output-more"
                      aria-label={`More for ${output.filename}`}
                      title="More"
                      className="btn-icon btn-icon-sm hit-44"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  }
                >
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

                <Dialog.Close asChild>
                  <button type="button" aria-label="Close preview" title="Close" className="btn-icon btn-icon-sm hit-44">
                    <X className="h-4 w-4" />
                  </button>
                </Dialog.Close>
              </div>
            </div>
          </div>

          <div
            ref={bodyScrollRef}
            onScroll={(e) => onStateChange?.({ mode: mdMode, scrollTop: e.currentTarget.scrollTop })}
            className="flex-1 overflow-auto bg-surface-canvas sm:p-6"
          >
            {error && (
              <div className="m-4 rounded-lg bg-surface-raised px-4 py-3 text-ui text-danger-fg">
                {error}
              </div>
            )}

            {output.kind === "image" && (
              <div className="flex h-full items-center justify-center p-4 sm:p-0">
                <img
                  onError={() => void outputAvailable(output.id)}
                  src={contentUrl}
                  alt={output.title}
                  className="max-h-full max-w-full rounded-lg object-contain shadow-[var(--shadow-soft)]"
                />
              </div>
            )}

            {output.kind === "mockup" && (
              <div className="flex h-full justify-center p-3 sm:p-0">
                <iframe
                  title={output.title}
                  src={contentUrl}
                  sandbox="allow-scripts"
                  className={`h-full rounded-lg bg-white shadow-[var(--shadow-soft)] transition-[width] duration-[var(--dur-select)] ease-[var(--ease-out)] ${
                    viewport === "mobile" ? "w-[390px] max-w-full" : "w-full"
                  }`}
                />
              </div>
            )}

            {output.kind === "report" && (
              <div className="min-h-full bg-surface-raised px-4 py-4 sm:mx-auto sm:min-h-0 sm:max-w-3xl sm:rounded-lg sm:p-6 sm:hairline">
                {loading ? (
                  <p className="text-ui text-fg-3">Loading report…</p>
                ) : textContent !== null ? (
                  isMarkdown && mdMode === "rendered" ? (
                    <div className="break-words">
                      <Markdown>{textContent}</Markdown>
                    </div>
                  ) : (
                    <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-meta leading-relaxed text-fg">
                      {textContent}
                    </pre>
                  )
                ) : null}
              </div>
            )}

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
          </div>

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
