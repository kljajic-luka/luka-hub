import { ChevronLeft, Download, Maximize2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchGitFile, fetchOutputText, getOutputContentUrl } from "../../api.ts";
import { isProtectedPathClient } from "../../utils/markdownFile.ts";
import { outputSubtitle } from "../../utils/fileScope.ts";
import type { InspectorItemTarget } from "../../utils/inspectorSource.ts";
import { Markdown } from "../Markdown.tsx";

/**
 * Inline preview for a reply's Markdown file or report inside the existing Mac Inspector pane
 * (ADR 0075, U16). Expands on demand to the full sheet/viewer while keeping mode and scroll.
 */
export function InspectorItemPreview({
  item,
  onBack,
  onExpand,
  onClose,
  onStateChange
}: {
  item: InspectorItemTarget;
  onBack: () => void;
  onExpand: (state: { mode?: "read" | "raw" | "rendered"; scrollTop: number }) => void;
  onClose: (pointer: boolean) => void;
  onStateChange?: (state: { mode?: "read" | "raw" | "rendered"; scrollTop: number }) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const scrollPos = useRef(item.scrollTop ?? 0);
  const [mode, setMode] = useState<"read" | "rendered" | "raw">(
    item.kind === "file" ? (item.mode ?? "read") : (item.mode ?? "rendered")
  );
  const [load, setLoad] = useState<
    | { status: "loading" }
    | { status: "ready"; text: string; key: string }
    | { status: "error"; message: string; key: string }
  >({ status: "loading" });

  const itemKey = item.kind === "file"
    ? `file:${item.workspaceId}:${item.threadId ?? ""}:${item.relPath}`
    : `report:${item.output.id}`;

  useEffect(() => {
    setMode(item.kind === "file" ? (item.mode ?? "read") : (item.mode ?? "rendered"));
    scrollPos.current = item.scrollTop ?? 0;
  }, [itemKey, item.kind, item.mode, item.scrollTop]);

  useEffect(() => {
    let cancelled = false;
    if (item.kind === "file") {
      if (item.relPath.startsWith("/")) {
        setLoad({ status: "error", key: itemKey, message: "This file is outside the thread's workspace, so the hub can't open it here." });
        return;
      }
      if (isProtectedPathClient(item.relPath)) {
        setLoad({ status: "error", key: itemKey, message: "Content of protected files is never shown." });
        return;
      }
      setLoad({ status: "loading" });
      void fetchGitFile({
        workspaceId: item.workspaceId,
        threadId: item.threadId ?? undefined,
        filePath: item.relPath
      })
        .then((res) => {
          if (!cancelled) setLoad({ status: "ready", key: itemKey, text: res.content });
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setLoad({
              status: "error",
              key: itemKey,
              message: err instanceof Error ? err.message : "Couldn't read the file."
            });
          }
        });
    } else if (item.output.kind === "report") {
      setLoad({ status: "loading" });
      void fetchOutputText(item.output.id)
        .then((text) => {
          if (!cancelled) setLoad({ status: "ready", key: itemKey, text });
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setLoad({
              status: "error",
              key: itemKey,
              message: err instanceof Error ? err.message : "Couldn't load the report."
            });
          }
        });
    } else {
      setLoad({ status: "ready", key: itemKey, text: "" });
    }
    return () => {
      cancelled = true;
    };
  }, [itemKey, item]);

  useLayoutEffect(() => {
    if (load.status === "ready" && scroller.current && scrollPos.current > 0) {
      scroller.current.scrollTop = scrollPos.current;
    }
  }, [load.status, itemKey]);

  const title = item.kind === "file"
    ? (item.relPath.split("/").pop() || item.relPath)
    : item.output.title;
  const subtitle = item.kind === "file"
    ? item.relPath
    : outputSubtitle(item.output);
  const isMarkdown = item.kind === "file" || (item.output.kind === "report" && item.output.filename.toLowerCase().endsWith(".md"));
  const readMode = item.kind === "file" ? "read" : "rendered";
  const contentUrl = item.kind === "report" ? getOutputContentUrl(item.output.id) : null;
  const readyText = load.status === "ready" && load.key === itemKey ? load.text : null;

  const setAndReportMode = (next: "read" | "rendered" | "raw") => {
    setMode(next);
    onStateChange?.({ mode: next, scrollTop: scrollPos.current });
  };

  return (
    <div
      data-craft="inspector-item"
      data-item-kind={item.kind}
      data-item-key={itemKey}
      className="flex h-full flex-col bg-surface-sidebar"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        const t = e.target as HTMLElement;
        if (t.closest("input, textarea, select, [contenteditable=true]")) return;
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }}
    >
      <div className="inspector-titlebar flex h-[var(--titlebar-h)] shrink-0 items-center gap-2 px-3">
        <button
          type="button"
          onClick={onBack}
          aria-keyshortcuts="Escape"
          className="btn btn-ghost btn-sm !px-1.5 text-fg-3"
        >
          <ChevronLeft className="h-4 w-4" />
          Back
        </button>
        <h2 className="min-w-0 flex-1 truncate text-ui font-semibold text-fg" title={title}>{title}</h2>
        <button
          type="button"
          data-craft="inspector-item-expand"
          aria-label={item.kind === "file" ? "Expand file" : "Expand report"}
          title="Expand"
          onClick={() => onExpand({ mode, scrollTop: scrollPos.current })}
          className="btn-icon btn-icon-sm"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={(e) => onClose(e.detail > 0)}
          aria-label="Close inspector"
          title="Close inspector"
          className="btn-icon"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-b border-hairline px-3.5 py-2">
        <span className="min-w-0 flex-1 truncate text-caption text-fg-3" title={subtitle}>{subtitle}</span>
        {isMarkdown && (
          <div className="segmented inline-flex shrink-0" role="group" aria-label="View">
            <button
              type="button"
              data-active={mode === readMode ? "true" : undefined}
              onClick={() => setAndReportMode(readMode)}
              className="px-2 text-caption"
            >
              Read
            </button>
            <button
              type="button"
              data-active={mode === "raw" ? "true" : undefined}
              onClick={() => setAndReportMode("raw")}
              className="px-2 text-caption"
            >
              Raw
            </button>
          </div>
        )}
      </div>

      <div
        ref={scroller}
        onScroll={(e) => {
          const next = e.currentTarget.scrollTop;
          scrollPos.current = next;
          onStateChange?.({ mode, scrollTop: next });
        }}
        className="safe-pb min-h-0 flex-1 overflow-y-auto thin-scroll px-4 py-3"
      >
        {load.status === "loading" && (
          <p className="text-ui text-fg-3">{item.kind === "file" ? "Loading file…" : "Loading report…"}</p>
        )}
        {load.status === "error" && load.key === itemKey && (
          <div role="alert" className="rounded-lg bg-surface-raised p-3 text-ui text-fg-2">
            <p className="font-medium text-fg">Couldn&apos;t open {title}</p>
            <p className="mt-1 text-fg-3">{load.message}</p>
          </div>
        )}
        {item.kind === "report" && item.output.kind === "image" && contentUrl && (
          <img src={contentUrl} alt={item.output.title} className="max-w-full rounded-lg object-contain" />
        )}
        {item.kind === "report" && item.output.kind === "mockup" && contentUrl && (
          <iframe
            title={item.output.title}
            src={contentUrl}
            sandbox="allow-scripts"
            className="h-[65vh] w-full rounded-lg bg-white"
          />
        )}
        {item.kind === "report" && item.output.kind === "file" && contentUrl && (
          <div className="flex flex-col items-start gap-2 rounded-lg bg-surface-raised p-3 text-ui text-fg-2">
            <p>Binary or custom output ({item.output.mimeType})</p>
            <a href={contentUrl} download={item.output.filename} className="btn btn-primary btn-sm">
              <Download className="h-3.5 w-3.5" />
              Download {item.output.filename}
            </a>
          </div>
        )}
        {readyText !== null && (item.kind === "file" || item.output.kind === "report") && (
          isMarkdown && mode !== "raw" ? (
            <div className="break-words">
              <Markdown size="sm">{readyText}</Markdown>
            </div>
          ) : (
            <pre className="whitespace-pre-wrap break-words font-mono text-caption leading-relaxed text-fg">
              {readyText}
            </pre>
          )
        )}
      </div>
    </div>
  );
}
