import type { ChangesPublication } from "../../shared/types/changes.ts";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject, type SetStateAction } from "react";
import { isMarkdownPath } from "../../utils/markdownFile.ts";
import { scopeWithFile, type ChangesScope } from "../../utils/changesReview.ts";
import { copyToClipboard } from "../../utils/format.ts";
import type { RunOutputRecord, ThreadMessage } from "../../types.ts";
import { outputAvailable } from "../../api.ts";
import type { ActiveThreadRun } from "../../utils/threadSessions.ts";
import { createOpenGate, filesInScope, scopeKey } from "../../utils/fileScope.ts";

export interface UseWorkspaceFilesInputs {
  setMarkdownFile: (value: SetStateAction<{ relPath: string; absPath: string; } | null>) => void;
  changesRef: RefObject<ChangesPublication | null>;
  openChanges: (filePath?: string | null, scope?: ChangesScope) => void;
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
}

export function useWorkspaceFiles({ setMarkdownFile, changesRef, openChanges, showToast, activeThreadId, filesThreadId, activeWorkspaceId, setPreviewOutput, setOutputs, messagesByThreadRef, updateThreadMessages, runsByThread, messagesByThread, outputs }: UseWorkspaceFilesInputs) {
  const handleOpenWorkspaceFile = useCallback(
    (relPath: string, absPath?: string) => {
      if (isMarkdownPath(relPath)) {
        setMarkdownFile({ relPath, absPath: absPath ?? relPath });
        return;
      }
      const scope = scopeWithFile(relPath, changesRef.current);
      if (scope) {
        openChanges(relPath, scope);
        return;
      }
      void copyToClipboard(relPath).then((ok) => {
        showToast(ok ? `Copied path: ${relPath}` : relPath, ok ? "success" : "info");
      });
    },
    [openChanges, showToast]
  );

  // A file opened from one thread does not stay open over another, and one still on its way
  // (the hub is checking it exists) does not open there either (ADR 0075 F40).
  const scope = `${scopeKey({ workspaceId: activeWorkspaceId, threadId: filesThreadId })}\u0000${activeThreadId ?? ""}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [gate] = useState(createOpenGate);
  useEffect(() => {
    gate.cancel();
    setMarkdownFile(null);
    setPreviewOutput(null);
  }, [scope]);

  const openOutputPreview = useCallback(async (out: RunOutputRecord) => {
    if (out.missing || out.generating) return;
    const stillHere = gate.begin(scopeRef.current);
    if (await outputAvailable(out.id) && stillHere(scopeRef.current)) setPreviewOutput(out);
  }, []);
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
  const inspectorFiles = useMemo(() => {
    const inScope = { workspaceId: activeWorkspaceId, threadId: filesThreadId };
    const run = filesThreadId ? runsByThread[filesThreadId] : undefined;
    const reply = run?.workspaceId === activeWorkspaceId ? messagesByThread[run.threadId]?.findLast(m => m.id === run.streamingMessageId) : undefined;
    const pending = filesInScope(reply?.metadata?.outputs?.filter(o => o.generating) ?? [], inScope);
    const saved = filesInScope(outputs, inScope);
    if (!pending.length) return saved;
    const liveIds = new Set(pending.map(o => o.runId));
    return [...pending, ...saved.filter(o => !liveIds.has(o.runId))];
  }, [activeWorkspaceId, filesThreadId, messagesByThread, outputs, runsByThread]);
  return { inspectorFiles, openOutputPreview, handleOpenWorkspaceFile };
}
