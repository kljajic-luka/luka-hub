import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowLeft,
  Check,
  Copy,
  CornerDownLeft,
  FileText,
  GitCompare,
  Link2,
  ListTree,
  MessageSquarePlus,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fetchGitFile } from "../api.ts";
import { copyStats } from "../utils/copyPayload.ts";
import { copyToClipboard } from "../utils/format.ts";
import { haptic, hapticFor } from "../utils/haptics.ts";
import {
  composeFromFile,
  extractOutline,
  formatBytes,
  readingStats,
  resolveRelativePath,
  sliceSection,
  threadTitleFor
} from "../utils/markdownFile.ts";
import { Markdown, type OpenFileOpts } from "./Markdown.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";
import { useNativeSheet } from "../hooks/useNativeSheet.ts";

export interface MarkdownFileTarget {
  relPath: string;
  absPath: string;
}

interface MarkdownFileSheetProps {
  target: MarkdownFileTarget | null;
  workspaceId: string;
  threadId?: string | null;
  hasDiff?: (relPath: string) => boolean;
  onClose: () => void;
  onOpenDiff?: (relPath: string) => void;
  /** Puts text into the thread's composer, so a copied instruction needs no paste. */
  onUseInComposer?: (text: string) => void;
  /** Starts a new thread with this text in its message box, on the same agent. */
  onStartThread?: (text: string, title: string) => void;
  initialMode?: "read" | "raw";
  initialScrollTop?: number;
  onStateChange?: (state: { mode: "read" | "raw"; scrollTop: number }) => void;
  onReturnFocus?: () => void;
}

type LoadState =
  | { status: "loading" }
  | { status: "ready"; content: string; sizeBytes: number }
  | { status: "error"; message: string };

const COPIED_MS = 1800;

/**
 * The in-thread reader for Markdown files an agent mentions: a right-hand sheet on
 * desktop and a swipeable bottom sheet on phones, with Read/Raw, an outline, copy for
 * the whole file or any one section, and "use in composer".
 */
export function MarkdownFileSheet({
  target,
  workspaceId,
  threadId,
  hasDiff,
  onClose,
  onOpenDiff,
  onUseInComposer,
  onStartThread,
  initialMode = "read",
  initialScrollTop = 0,
  onStateChange,
  onReturnFocus
}: MarkdownFileSheetProps) {
  const [stack, setStack] = useState<MarkdownFileTarget[]>(() => (target ? [target] : []));
  // The iPhone app shows this in its own full-height sheet (ADR 0048 F5).
  const sheetRoot = useNativeSheet(true, onClose, { id: "file", detent: "large" });
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [mode, setMode] = useState<"read" | "raw">(initialMode);
  const restoredScroll = useRef(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setStack(target ? [target] : []);
  }, [target]);

  const current = stack[stack.length - 1] ?? null;
  const relPath = current?.relPath ?? "";
  const fileName = relPath.split("/").pop() || relPath;
  const dirName = relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "";
  const outsideWorkspace = relPath.startsWith("/");

  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    setMode(current === target ? initialMode : "read");
    setActiveSlug(null);
    restoredScroll.current = current !== target || initialScrollTop <= 0;
    scrollRef.current?.scrollTo({ top: 0 });
    if (current.relPath.startsWith("/")) {
      setLoad({
        status: "error",
        message: "This file is outside the thread's workspace, so the hub can't open it here."
      });
      return;
    }
    setLoad({ status: "loading" });
    void fetchGitFile({ workspaceId, threadId: threadId ?? undefined, filePath: current.relPath })
      .then((res) => {
        if (!cancelled) setLoad({ status: "ready", content: res.content, sizeBytes: res.sizeBytes });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoad({ status: "error", message: err instanceof Error ? err.message : "Couldn't read the file." });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [current, workspaceId, threadId]);

  useEffect(() => {
    if (load.status !== "ready" || restoredScroll.current || !scrollRef.current) return;
    restoredScroll.current = true;
    scrollRef.current.scrollTop = initialScrollTop;
  }, [load.status, initialScrollTop]);

  const setViewMode = (next: "read" | "raw") => {
    setMode(next);
    onStateChange?.({ mode: next, scrollTop: scrollRef.current?.scrollTop ?? initialScrollTop });
  };

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    []
  );

  const content = load.status === "ready" ? load.content : "";
  const docStats = useMemo(() => copyStats(content), [content]);
  useEffect(() => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    setCopied(null);
    setManualCopy(null);
  }, [content, relPath]);
  const outline = useMemo(() => extractOutline(content), [content]);
  const headingIds = useMemo(() => new Map(outline.map((h) => [h.line, h.slug])), [outline]);
  const stats = useMemo(() => readingStats(content), [content]);
  const showOutline = outline.length >= 3;

  const flashCopied = useCallback((key: string) => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    setCopied(key);
    hapticFor("copy");
    copiedTimer.current = setTimeout(() => setCopied(null), COPIED_MS);
  }, []);

  const copy = useCallback(
    async (key: string, text: string) => {
      if (await copyToClipboard(text)) { setManualCopy(null); flashCopied(key); }
      else { setCopied(null); setManualCopy(text); }
    },
    [flashCopied]
  );

  const copyAll = useCallback(() => {
    if (load.status === "ready") void copy("all", load.content);
  }, [copy, load]);

  // Keyboard: C copies the file, R flips Read/Raw (never while typing or selecting).
  useEffect(() => {
    if (!current) return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (window.getSelection()?.toString()) return;
      const k = e.key.toLowerCase();
      if (k === "c") {
        e.preventDefault();
        copyAll();
      } else if (k === "r") {
        e.preventDefault();
        setMode((m) => (m === "read" ? "raw" : "read"));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, copyAll]);

  // Track the heading in view for the outline.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || mode !== "read" || !showOutline) return;
    const heads = Array.from(root.querySelectorAll<HTMLElement>(".md-heading[id]"));
    if (heads.length === 0) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveSlug(visible[0].target.id);
      },
      { root, rootMargin: "0px 0px -70% 0px", threshold: 0 }
    );
    heads.forEach((h) => obs.observe(h));
    return () => obs.disconnect();
  }, [mode, showOutline, content]);

  const jumpTo = (slug: string) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`#${CSS.escape(slug)}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveSlug(slug);
    setOutlineOpen(false);
  };

  const openLinked = useCallback(
    (nextRel: string, nextAbs: string, opts?: OpenFileOpts) => {
      const resolvedRel = opts?.relativeToDocument ? resolveRelativePath(relPath, nextRel) : nextRel;
      if (!/\.(md|markdown|mdx)$/i.test(resolvedRel)) {
        void copy(`path:${resolvedRel}`, resolvedRel);
        return;
      }
      setStack((s) => [...s, { relPath: resolvedRel, absPath: opts?.relativeToDocument ? resolvedRel : nextAbs }]);
    },
    [copy, relPath]
  );

  const sendToComposer = useCallback(
    (text: string) => {
      if (!onUseInComposer) return;
      onUseInComposer(text);
      haptic("selection");
      onClose();
    },
    [onClose, onUseInComposer]
  );

  const startThread = useCallback(
    (text: string, title: string) => {
      if (!onStartThread) return;
      haptic("selection");
      onStartThread(text, title);
    },
    [onStartThread]
  );

  const renderHeadingAction = useCallback(
    (line: number): ReactNode => {
      const key = `section:${line}`;
      const done = copied === key;
      const heading = outline.find((h) => h.line === line)?.text;
      const section = () => sliceSection(content, line, outline);
      return (
        <span className="md-section-actions" data-done={done ? "true" : undefined}>
          <button
            type="button"
            className="md-section-btn"
            aria-label={done ? "Section copied" : `Copy section ${heading ?? ""}`.trim()}
            title="Copy this section"
            onClick={(e) => {
              e.stopPropagation();
              void copy(key, section());
            }}
          >
            {done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            <span>{done ? "Copied" : "Copy"}</span>
          </button>
          {onUseInComposer && (
            <button
              type="button"
              className="md-section-btn"
              aria-label={`Put section ${heading ?? ""} in the message box`}
              title="Put this section in the message box"
              onClick={(e) => {
                e.stopPropagation();
                sendToComposer(composeFromFile(relPath, section(), heading));
              }}
            >
              <CornerDownLeft className="h-3 w-3" />
              <span>To message</span>
            </button>
          )}
          {onStartThread && (
            <button
              type="button"
              className="md-section-btn"
              aria-label={`Start a new thread from section ${heading ?? ""}`}
              title="Start a new thread with this section, ready to send"
              onClick={(e) => {
                e.stopPropagation();
                startThread(composeFromFile(relPath, section(), heading), threadTitleFor(relPath, heading));
              }}
            >
              <MessageSquarePlus className="h-3 w-3" />
              <span>New thread</span>
            </button>
          )}
        </span>
      );
    },
    [content, copied, copy, outline, onStartThread, onUseInComposer, relPath, sendToComposer, startThread]
  );

  if (!target || !current) return null;

  const diffAvailable = Boolean(hasDiff?.(relPath) && onOpenDiff);
  const ready = load.status === "ready";

  const copyButton = (big = false) => (
    <button
      type="button"
      disabled={!ready}
      onClick={copyAll}
      className={`btn btn-sm ${copied === "all" ? "btn-ghost text-success-fg" : "btn-primary"} ${big ? "min-h-[44px] flex-1 justify-center text-ui" : ""}`}
      aria-label={copied === "all" ? `Copied ${fileName}` : `Copy ${fileName}`}
      title="Copy the whole file (C)"
    >
      {copied === "all" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      <span>{copied === "all" ? "Copied" : "Copy all"} {docStats.lines} {docStats.lines === 1 ? "line" : "lines"}</span>
    </button>
  );

  const composerButton = (big = false) =>
    onUseInComposer ? (
      <button
        type="button"
        disabled={!ready}
        onClick={() => {
          if (load.status === "ready") sendToComposer(composeFromFile(relPath, load.content));
        }}
        className={`btn btn-ghost btn-sm ${big ? "min-h-[44px] flex-1 justify-center text-ui hairline" : ""}`}
        title="Put the whole file in the message box"
      >
        <CornerDownLeft className="h-3.5 w-3.5" />
        <span className={big ? "" : "hidden lg:inline"}>Use in message</span>
      </button>
    ) : null;

  const threadButton = (big = false) =>
    onStartThread ? (
      <button
        type="button"
        disabled={!ready}
        onClick={() => {
          if (load.status === "ready") startThread(composeFromFile(relPath, load.content), threadTitleFor(relPath));
        }}
        className={`btn btn-ghost btn-sm ${big ? "min-h-[44px] justify-center px-3 hairline" : ""}`}
        aria-label="Start a new thread with this file"
        title="Start a new thread with this file, ready to send"
      >
        <MessageSquarePlus className="h-3.5 w-3.5" />
        <span className={big ? "sr-only" : "hidden lg:inline"}>New thread</span>
      </button>
    ) : null;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} modal={!sheetRoot}>
      <Dialog.Portal container={sheetRoot ?? undefined}>
        {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)] md:bg-[color-mix(in_srgb,var(--scrim)_55%,transparent)]" />}
        <Dialog.Content
          aria-describedby={undefined}
          onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
          onCloseAutoFocus={onReturnFocus ? (e) => { e.preventDefault(); onReturnFocus(); } : undefined}
          className={
            sheetRoot
              ? "mdfile-sheet native-sheet-content"
              : "mdfile-sheet anim-sheet fixed inset-x-0 bottom-0 z-50 flex h-[92dvh] flex-col rounded-t-2xl bg-surface-raised shadow-[var(--shadow-elevated)] md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-[min(1040px,94vw)] md:rounded-none md:border-l md:border-hairline"
          }
        >
          {!sheetRoot && <SheetGrabber className="md:hidden" />}

          <header className="flex items-start gap-2.5 border-b border-hairline px-3.5 pb-2.5 pt-1 md:px-5 md:py-3">
            {stack.length > 1 && (
              <button
                type="button"
                onClick={() => setStack((s) => s.slice(0, -1))}
                className="btn-icon btn-icon-sm hit-44 mt-0.5"
                aria-label="Back to the previous file"
                title={`Back to ${stack[stack.length - 2]?.relPath.split("/").pop()}`}
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="mt-0.5 hidden h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-tint text-accent-fg sm:flex hairline">
              <FileText className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="truncate text-title font-semibold leading-tight text-fg">
                {fileName}
              </Dialog.Title>
              <button
                type="button"
                onClick={() => void copy("path", relPath)}
                className="group/path flex max-w-full items-center gap-1 truncate font-mono text-caption text-fg-3 hover:text-fg-2"
                title="Copy path"
              >
                <span className="truncate">{dirName ? `${dirName}/` : "./"}</span>
                {copied === "path" ? (
                  <Check className="h-3 w-3 shrink-0 text-success-fg" />
                ) : (
                  <Link2 className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover/path:opacity-100" />
                )}
              </button>
              {ready && (
                <p className="mt-0.5 text-caption text-fg-3">
                  {stats.words.toLocaleString()} words · {stats.minutes} min read · {formatBytes(load.sizeBytes)}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <div className="segmented inline-flex" role="group" aria-label="View">
                <button
                  type="button"
                  data-active={mode === "read" ? "true" : undefined}
                  onClick={() => setViewMode("read")}
                  className="hit-44 px-2 text-meta"
                  title="Rendered (R)"
                >
                  Read
                </button>
                <button
                  type="button"
                  data-active={mode === "raw" ? "true" : undefined}
                  onClick={() => setViewMode("raw")}
                  className="hit-44 px-2 text-meta"
                  title="Markdown source (R)"
                >
                  Raw
                </button>
              </div>
              {showOutline && mode === "read" && (
                <button
                  type="button"
                  onClick={() => setOutlineOpen((o) => !o)}
                  className="btn-icon btn-icon-sm hit-44 lg:hidden"
                  aria-label="Outline"
                  aria-expanded={outlineOpen}
                >
                  <ListTree className="h-4 w-4" />
                </button>
              )}
              {diffAvailable && (
                <button
                  type="button"
                  onClick={() => onOpenDiff?.(relPath)}
                  className="btn btn-ghost btn-sm hidden sm:inline-flex"
                  title="See what changed in this file"
                >
                  <GitCompare className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Diff</span>
                </button>
              )}
              <div className="hidden items-center gap-1 sm:flex">
                {threadButton()}
                {composerButton()}
                {copyButton()}
              </div>
              <Dialog.Close asChild>
                <button type="button" aria-label="Close" className="btn-icon btn-icon-sm hit-44">
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
          </header>

          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {showOutline && mode === "read" && (
              <nav
                aria-label="Outline"
                data-open={outlineOpen ? "true" : undefined}
                className="mdfile-outline thin-scroll"
              >
                <p className="mb-1.5 px-2 text-caption font-semibold uppercase tracking-[0.08em] text-fg-3">
                  On this page
                </p>
                {outline.map((h) => (
                  <button
                    key={h.slug}
                    type="button"
                    onClick={() => jumpTo(h.slug)}
                    data-active={activeSlug === h.slug ? "true" : undefined}
                    style={{ paddingLeft: `${8 + (h.level - Math.min(...outline.map((o) => o.level))) * 12}px` }}
                    className="mdfile-outline-item"
                    title={h.text}
                  >
                    {h.text}
                  </button>
                ))}
              </nav>
            )}

            <div
              ref={scrollRef}
              onScroll={(e) => onStateChange?.({ mode, scrollTop: e.currentTarget.scrollTop })}
              className="thin-scroll min-w-0 flex-1 overflow-y-auto overscroll-contain"
            >
              {load.status === "loading" && (
                <div className="mx-auto max-w-[72ch] space-y-3 px-5 py-8" aria-label="Loading">
                  {[72, 100, 92, 96, 60, 88, 94].map((w, i) => (
                    <div key={i} className="mdfile-skeleton" style={{ width: `${w}%`, height: i === 0 ? 22 : 12 }} />
                  ))}
                </div>
              )}

              {load.status === "error" && (
                <div className="mx-auto max-w-md px-5 py-12 text-center">
                  <p className="text-ui font-medium text-fg">Couldn't open {fileName}</p>
                  <p className="mt-1 text-ui text-fg-2">{load.message}</p>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm mt-4 hairline"
                    onClick={() => void copy("path", outsideWorkspace ? current.absPath : relPath)}
                  >
                    {copied === "path" ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                    {copied === "path" ? "Copied path" : "Copy path"}
                  </button>
                </div>
              )}

              {ready && mode === "read" && (
                <article className="mdfile-article mx-auto max-w-[72ch] break-words px-4 pb-28 pt-5 sm:px-8 sm:pb-16 sm:pt-7">
                  <Markdown
                    headingIds={headingIds}
                    renderHeadingAction={renderHeadingAction}
                    onOpenWorkspaceFile={openLinked}
                  >
                    {load.content}
                  </Markdown>
                </article>
              )}

              {ready && mode === "raw" && (
                <pre className="mdfile-raw pb-28 sm:pb-10">
                  {load.content.replace(/\n$/, "").split("\n").map((line, i) => (
                    <span key={i} className="mdfile-raw-line">
                      {line || "​"}
                      {"\n"}
                    </span>
                  ))}
                </pre>
              )}
            </div>
          </div>

          {copied === "all" && <small className="px-3 text-fg-2" role="status">{docStats.characters} characters · {docStats.excerpt}</small>}
          {manualCopy !== null && <label className="px-3 text-meta">Clipboard unavailable. Select and copy:
            <textarea readOnly value={manualCopy} ref={el => { if (el) { el.focus(); el.select(); } }} />
          </label>}
          {/* Thumb-reach actions on phones. */}
          <div className="flex gap-2 border-t border-hairline bg-surface-raised px-3.5 pb-[max(10px,env(safe-area-inset-bottom))] pt-2.5 sm:hidden">
            {threadButton(true)}
            {composerButton(true)}
            {copyButton(true)}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
