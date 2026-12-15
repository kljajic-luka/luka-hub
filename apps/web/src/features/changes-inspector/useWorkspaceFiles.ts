import type { ChangesPublication } from "../../shared/types/changes.ts";
import { useCallback, useEffect, useMemo, type RefObject, type SetStateAction } from "react";
import { isMarkdownPath } from "../../utils/markdownFile.ts";
import { scopeWithFile, type ChangesScope } from "../../utils/changesReview.ts";
import { copyToClipboard } from "../../utils/format.ts";
import type { RunOutputRecord, ThreadMessage } from "../../types.ts";
import { outputAvailable } from "../../api.ts";
import type { ActiveThreadRun } from "../../utils/threadSessions.ts";

export interface UseWorkspaceFilesInputs {
  setMarkdownFile: (value: SetStateAction<{ relPath: string; absPath: string; } | null>) => void;
  changesRef: RefObject<ChangesPublication | null>;
  openChanges: (filePath?: string | null, scope?: ChangesScope) => void;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  activeThreadId: string | null;
  activeWorkspaceId: string;
  setPreviewOutput: (value: SetStateAction<RunOutputRecord | null>) => void;
  setOutputs: (value: SetStateAction<RunOutputRecord[]>) => void;
  messagesByThreadRef: RefObject<Record<string, ThreadMessage[]>>;
  updateThreadMessages: (threadId: string, updater: (cur: ThreadMessage[]) => ThreadMessage[]) => void;
  runsByThread: { [x: string]: ActiveThreadRun; };
  messagesByThread: { [x: string]: ThreadMessage[]; };
  outputs: RunOutputRecord[];
}

export function useWorkspaceFiles({ setMarkdownFile, changesRef, openChanges, showToast, activeThreadId, activeWorkspaceId, setPreviewOutput, setOutputs, messagesByThreadRef, updateThreadMessages, runsByThread, messagesByThread, outputs }: UseWorkspaceFilesInputs) {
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

  // A file opened from one thread should not stay open over another.
  useEffect(() => {
    setMarkdownFile(null);
  }, [activeThreadId, activeWorkspaceId]);

  const openOutputPreview = useCallback(async (out: RunOutputRecord) => {
    if (!out.missing && !out.generating && await outputAvailable(out.id)) setPreviewOutput(out);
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

  // The inspector covers the workspace, including runs in background threads.
  const inspectorFiles = useMemo(() => {
    const pending = Object.values(runsByThread).flatMap(run => {
      if (run.workspaceId !== activeWorkspaceId) return [];
      const reply = messagesByThread[run.threadId]?.findLast(m => m.id === run.streamingMessageId);
      return reply?.metadata?.outputs?.filter(o => o.generating) ?? [];
    });
    if (!pending.length) return outputs;
    const liveIds = new Set(pending.map(o => o.runId));
    return [...pending, ...outputs.filter(o => !liveIds.has(o.runId))];
  }, [activeWorkspaceId, messagesByThread, outputs, runsByThread]);
  return { inspectorFiles, openOutputPreview, handleOpenWorkspaceFile };
}
