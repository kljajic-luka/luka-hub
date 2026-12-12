import { useNativeSheet } from "../hooks/useNativeSheet.ts";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Copy, Download, Monitor, Smartphone, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchOutputText, getOutputContentUrl, outputAvailable } from "../api.ts";
import type { RunOutputRecord } from "../types.ts";
import { copyToClipboard } from "../utils/format.ts";
import {
  MAX_PREFETCH_OUTPUT_BYTES,
  copyOutputToClipboard,
  isTextCopyableOutput
} from "../utils/outputCopy.ts";
import { Markdown } from "./Markdown.tsx";

interface OutputPreviewModalProps {
  output: RunOutputRecord | null;
  onClose: () => void;
  onDelete?: (id: string) => Promise<void>;
}

export function OutputPreviewModal({ output, onClose, onDelete }: OutputPreviewModalProps) {
  // The iPhone app shows this in its own full-height sheet (ADR 0048 F5).
  const sheetRoot = useNativeSheet(Boolean(output), onClose, { id: "output", detent: "large" });
  const [textContent, setTextContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [mdMode, setMdMode] = useState<"rendered" | "raw">("rendered");
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmDelete]);

  useEffect(() => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus("idle");
    setConfirmDelete(false);

    if (!output) {
      setTextContent(null);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setViewport("desktop");
    setMdMode("rendered");

    if (output.kind === "report") {
      setLoading(true);
      setError(null);
      void fetchOutputText(output.id)
        .then((txt) => {
          if (!cancelled) setTextContent(txt);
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
      setTextContent(null);
      setLoading(false);
      setError(null);
      void fetchOutputText(output.id)
        .then((txt) => {
          if (!cancelled) setTextContent(txt);
        })
        .catch(() => {
          // Quietly ignore prefetch failure; explicit Copy retries on demand.
        });
    } else {
      setTextContent(null);
      setLoading(false);
      setError(null);
    }

    return () => {
      cancelled = true;
    };
  }, [output]);

  if (!output) return null;

  const contentUrl = getOutputContentUrl(output.id);
  const isMarkdown = output.filename.toLowerCase().endsWith(".md");
  const copyable = isTextCopyableOutput(output);

  async function handleCopy() {
    if (!output || !copyable || copyStatus === "copying") return;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus("copying");
    const result = await copyOutputToClipboard({
      outputId: output.id,
      cachedText: textContent,
      fetchText: fetchOutputText,
      copyText: copyToClipboard
    });
    if (result.ok) {
      if (result.text !== undefined) {
        setTextContent(result.text);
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

  async function handleDelete() {
    if (!output || !onDelete || deleting) return;
    if (!confirmDelete) return setConfirmDelete(true);
    setConfirmDelete(false);
    setDeleting(true);
    try {
      await onDelete(output.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete output");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog.Root open={Boolean(output)} onOpenChange={(open) => !open && onClose()} modal={!sheetRoot}>
      <Dialog.Portal container={sheetRoot ?? undefined}>
        {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />}
        <Dialog.Content
          aria-describedby={undefined}
          onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
          className={
            sheetRoot
              ? "native-sheet-content native-sheet-overlay"
              : "anim-dialog fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface-overlay pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-elevated)] sm:inset-8 sm:rounded-xl sm:pt-0 sm:pb-0"
          }
        >
          <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-hairline bg-surface-overlay px-3.5 py-2.5 sm:gap-3 sm:px-5 sm:py-3">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-title font-semibold text-fg">
                {output.title}
              </Dialog.Title>
              <p className="truncate font-mono text-caption text-fg-3">
                {output.filename} · {output.kind}
                {output.agent ? ` · ${output.agent}` : ""}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {output.kind === "report" && isMarkdown && (
                <div className="segmented mr-1 inline-flex">
                  <button
                    type="button"
                    data-active={mdMode === "rendered" ? "true" : undefined}
                    onClick={() => setMdMode("rendered")}
                    className="hit-44 px-2 text-meta"
                  >
                    Read
                  </button>
                  <button
                    type="button"
                    data-active={mdMode === "raw" ? "true" : undefined}
                    onClick={() => setMdMode("raw")}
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
                className="btn btn-ghost btn-sm"
                title="Download output"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Download</span>
              </a>

              {onDelete && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                  className={`btn btn-sm ${confirmDelete ? "btn-danger" : "btn-ghost text-danger-fg"}`}
                  aria-label={confirmDelete ? `Tap again to delete ${output.filename}` : `Delete ${output.filename}`}
                  title={confirmDelete ? "Tap again to delete" : "Delete output"}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {confirmDelete && <span>Delete?</span>}
                </button>
              )}

              <Dialog.Close asChild>
                <button type="button" aria-label="Close preview" className="btn-icon btn-icon-sm hit-44">
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
          </div>

          <div className="flex-1 overflow-auto bg-surface-canvas sm:p-6">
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
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
