import type { ChangesPublication } from "../../shared/types/changes.ts";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject, type SetStateAction } from "react";
import { isMarkdownPath } from "../../utils/markdownFile.ts";
import { findFileInScope, type ChangesScope } from "../../utils/changesReview.ts";
import { copyToClipboard } from "../../utils/format.ts";
import type { RunOutputRecord, ThreadMessage } from "../../types.ts";
import { outputAvailable } from "../../api.ts";
import { withPendingOutputs } from "../../utils/outputCollections.ts";
import { findOutput, outputTarget, type OutputTarget } from "../../utils/outputLinks.ts";
import type { ActiveThreadRun } from "../../utils/threadSessions.ts";
import { createOpenGate, filesInScope, scopeKey } from "../../utils/fileScope.ts";
import type { InspectorView } from "../../utils/inspectorPrefs.ts";
import { captureReturnPoint, consumeReplyClick, type InspectorItemTarget, type InspectorReturnPoint } from "../../utils/inspectorSource.ts";
import type { FromWall } from "../../shared/types/stage.ts";
import type { ReplyOpenOrigin } from "./useChangesReview.ts";

type ReplyClick = ReturnType<typeof consumeReplyClick>;

export interface UseWorkspaceFilesInputs {
  setMarkdownFile: (value: SetStateAction<{ relPath: string; absPath: string; } | null>) => void;
  changesRef: RefObject<ChangesPublication | null>;
  openChanges: (filePath?: string | null, scope?: ChangesScope, origin?: ReplyOpenOrigin) => void;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  activeThreadId: string | null;
  /** The thread on screen: null on Home, the Inbox and other pages, even with a thread open behind them. */
  filesThreadId: string | null;
  activeWorkspaceId: string;
  setPreviewOutput: (value: SetStateAction<RunOutputRecord | null>) => void;
  setOutputs: (value: SetStateAction<RunOutputRecord[]>) => void;
  messagesByThreadRef: RefObject<Record<string, ThreadMessage[]>>;
  updateThreadMessages: (threadId: string, updater: (cur: ThreadMessage[]) => ThreadMessage[]) => void;
  runsByThread: { [x: string]: ActiveThreadRun; };
  messagesByThread: { [x: string]: ThreadMessage[]; };
  outputs: RunOutputRecord[];
  inspectorLayoutMode?: "push" | "overlay" | "sheet";
  inspectorOpen?: boolean;
  inspectorView?: InspectorView;
  setInspectorItem?: (value: SetStateAction<InspectorItemTarget | null>) => void;
  setInspectorItemExpanded?: (value: SetStateAction<boolean>) => void;
  setTransientInspectorOpen?: (value: SetStateAction<boolean>) => void;
  setFromReply?: (value: SetStateAction<boolean>) => void;
  returnPointRef?: RefObject<InspectorReturnPoint | null>;
  clearInspectorSource?: () => void;
  /** The stage (ADR 0082 slice 06). It takes a file from anywhere but a sheet that lies over the page. */
  stage?: { takes: (button: HTMLElement | null) => boolean; open: (file: RunOutputRecord, button: HTMLElement | null, wall?: FromWall) => void };
}

export function useWorkspaceFiles({
  setMarkdownFile, changesRef, openChanges, showToast, activeThreadId, filesThreadId, activeWorkspaceId,
  setPreviewOutput, setOutputs, messagesByThreadRef, updateThreadMessages, runsByThread, messagesByThread, outputs,
  inspectorLayoutMode = "sheet", inspectorOpen = false, inspectorView = "overview",
  setInspectorItem, setInspectorItemExpanded, setTransientInspectorOpen, setFromReply, returnPointRef, clearInspectorSource, stage
}: UseWorkspaceFilesInputs) {
  // A file opened from one thread does not stay open over another, and one still on its way
  // (the hub is checking it exists) does not open there either (ADR 0075 F40).
  const scope = `${scopeKey({ workspaceId: activeWorkspaceId, threadId: filesThreadId })}\u0000${activeThreadId ?? ""}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const inspectorScope = scopeKey({ workspaceId: activeWorkspaceId, threadId: activeThreadId });

  const openReplyItem = useCallback((target: InspectorItemTarget, element: HTMLElement | null, messageId: string | null) => {
    if (!setInspectorItem) return false;
    if (returnPointRef) {
      returnPointRef.current = captureReturnPoint({
        element,
        messageId,
        scope: inspectorScope,
        priorOpen: inspectorOpen,
        priorView: inspectorView
      });
    }
    setFromReply?.(true);
    setInspectorItemExpanded?.(false);
    setInspectorItem(target);
    if (!inspectorOpen) setTransientInspectorOpen?.(true);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('[data-craft="inspector-item"] button[aria-keyshortcuts="Escape"]')?.focus({ preventScroll: true });
    });
    return true;
  }, [setInspectorItem, setInspectorItemExpanded, setTransientInspectorOpen, setFromReply, returnPointRef, inspectorScope, inspectorOpen, inspectorView]);

  const [gate] = useState(createOpenGate);

  /** The one viewer for a saved file: beside the thread on the Mac, over it on a phone. */
  const showOutput = useCallback((out: RunOutputRecord, replyClick: ReplyClick, button?: HTMLElement, wall?: FromWall) => {
    const opener = button ?? replyClick?.element ?? null;
    if (stage?.takes(opener)) return stage.open(out, opener, wall);
    if (inspectorLayoutMode !== "sheet" && replyClick && setInspectorItem) {
      openReplyItem(
        { kind: "report", output: out, workspaceId: activeWorkspaceId, threadId: activeThreadId, mode: "rendered", scrollTop: 0 },
        button ?? replyClick.element,
        replyClick.messageId
      );
      return;
    }
    setPreviewOutput(out);
  }, [inspectorLayoutMode, activeWorkspaceId, activeThreadId, openReplyItem, setInspectorItem, setPreviewOutput, stage?.takes, stage?.open]);

  /** A path into a run's outputs opens only what the hub saved for this thread (ADR 0082). */
  const openOutputTarget = useCallback(async (target: OutputTarget, replyClick: ReplyClick) => {
    if (!activeThreadId) return;
    const stillHere = gate.begin(scopeRef.current);
    const running = runsByThread[activeThreadId];
    const live = messagesByThreadRef.current[activeThreadId]?.find(m => m.id === running?.streamingMessageId)?.metadata?.outputs;
    const found = await findOutput(target, activeThreadId, !running ? null : live?.some(o => o.state) ? "ready" : "done");
    if (!stillHere(scopeRef.current)) return;
    if ("output" in found) showOutput(found.output, replyClick);
    else showToast(found.message, "info");
  }, [activeThreadId, gate, runsByThread, showOutput, showToast]);

  const handleOpenWorkspaceFile = useCallback(
    (relPath: string, absPath?: string) => {
      const replyClick = consumeReplyClick();
      const target = outputTarget(absPath ?? relPath);
      if (target) {
        void openOutputTarget(target, replyClick);
        return;
      }
      if (isMarkdownPath(relPath)) {
        if (inspectorLayoutMode !== "sheet" && replyClick && setInspectorItem) {
          openReplyItem(
            { kind: "file", relPath, absPath: absPath ?? relPath, workspaceId: activeWorkspaceId, threadId: activeThreadId, mode: "read", scrollTop: 0 },
            replyClick.element,
            replyClick.messageId
          );
          return;
        }
        setMarkdownFile({ relPath, absPath: absPath ?? relPath });
        return;
      }
      const found = findFileInScope(relPath, changesRef.current);
      if (found) {
        const origin: ReplyOpenOrigin | undefined = replyClick
          ? { source: "reply", element: replyClick.element, messageId: replyClick.messageId }
          : undefined;
        openChanges(found.row.path, found.scope, origin);
        return;
      }
      void copyToClipboard(relPath).then((ok) => {
        showToast(ok ? `Copied path: ${relPath}` : relPath, ok ? "success" : "info");
      });
    },
    [openChanges, showToast, inspectorLayoutMode, activeWorkspaceId, activeThreadId, openReplyItem, openOutputTarget, setInspectorItem, setMarkdownFile]
  );

  useEffect(() => {
    gate.cancel();
    setMarkdownFile(null);
    setPreviewOutput(null);
    clearInspectorSource?.();
  }, [scope]);

  // What opened the phone's viewer gets the focus back when it closes.
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  const openOutputPreview = useCallback(async (out: RunOutputRecord, button?: HTMLButtonElement, wall?: FromWall) => {
    if (out.missing || out.generating) return;
    previewOpener.current = button ?? null;
    const replyClick = consumeReplyClick();
    const stillHere = gate.begin(scopeRef.current);
    if (await outputAvailable(out.id) && stillHere(scopeRef.current)) showOutput(out, replyClick, button, wall);
  }, [gate, showOutput]);
  useEffect(() => {
    const missing = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      const mark = (out: RunOutputRecord) => out.id === id ? { ...out, missing: true } : out;
      setPreviewOutput(out => out?.id === id ? null : out);
      setOutputs(prev => prev.map(mark));
      for (const [tid, rows] of Object.entries(messagesByThreadRef.current)) {
        if (!rows.some(m => m.metadata?.outputs?.some(o => o.id === id))) continue;
        updateThreadMessages(tid, prev => prev.map(m => m.metadata?.outputs?.some(o => o.id === id)
          ? { ...m, metadata: { ...m.metadata, outputs: m.metadata.outputs.map(mark) } } : m));
      }
    };
    window.addEventListener("hub-output-missing", missing);
    return () => window.removeEventListener("hub-output-missing", missing);
  }, [updateThreadMessages]);

  // The inspector shows the open thread's files only, including ones its run is still making.
  // Home has no thread, so it shows none (ADR 0075 F40).
  const run = filesThreadId ? runsByThread[filesThreadId] : undefined;
  const reply = run?.workspaceId === activeWorkspaceId ? messagesByThread[run.threadId]?.findLast(m => m.id === run.streamingMessageId) : undefined;
  const inspectorFiles = useMemo(() => {
    const inScope = { workspaceId: activeWorkspaceId, threadId: filesThreadId };
    return withPendingOutputs(filesInScope(outputs, inScope), filesInScope(reply?.metadata?.outputs ?? [], inScope));
  }, [activeWorkspaceId, filesThreadId, reply, outputs]);
  return { inspectorFiles, pendingTotals: reply?.metadata?.outputTotals, openOutputPreview, previewOpener, handleOpenWorkspaceFile };
}
